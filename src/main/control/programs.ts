import { findProgram, type ControlProgram } from "@shared/control";
import { Blocked, type Ask, type StepOutcome } from "./browser";
import type { StepCommand } from "./channel";
import { isShape } from "./mouse";
import { nameIn, sameName, type ElementInfo } from "./page";
import type { Picture, ProgramAct, ProgramView } from "./programDriver";
import type { Driver } from "./programProcess";

const WINDOW_MS = 20_000;
/** After this long without a new window the program is taken for one that was already open. */
const ATTACH_MS = 1_500;
const CHECKS = new Set(["expect", "wait_for"]);
/** These need a real mouse or keyboard, which belong to the person. A movement of the mouse is asked for by name. */
const BY_HAND = new Set(["key", "hover", "right_click"]);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface ProgramsOptions {
  driver: () => Driver;
  allowed: () => ControlProgram[];
  exists: (path: string) => boolean;
  /** A picture as base64 JPEG. */
  encode: (picture: Picture) => string;
  windowMs?: number;
}

/** Does the steps of a test in an installed Windows program, with the same results as the test browser. */
export class TestPrograms {
  private driver: Driver | null = null;
  private name = "";
  /** The dialog the program waits for and answers nobody. */
  private waiting = "";
  /** Elements of the last look. */
  private seen: ElementInfo[] = [];
  /** Changes when the person stops a test. */
  private turn = 0;

  constructor(private readonly opts: ProgramsOptions) {}

  private get d(): Driver {
    return (this.driver ??= this.opts.driver());
  }

  /** The person stopped the test: nothing more is done, the window stays as it is. */
  async drop(): Promise<void> {
    this.turn++;
  }

  async close(): Promise<void> {
    this.turn++;
    this.driver?.dispose();
    this.driver = null;
  }

  /** Closes what the previous point left open, so every point starts from the beginning. */
  async reset(): Promise<void> {
    if (!this.driver) return;
    try {
      if (await this.d.isOpen()) {
        await this.d.close();
        for (let i = 0; i < 8 && (await this.d.isOpen()); i++) await pause(250);
      }
      await this.d.end();
    } catch {
      // a hung program, the next start gets a new process
    }
  }

  private check(turn: number): void {
    if (turn !== this.turn) throw new Blocked("control.note.closed");
  }

  private async launch(wanted: string, turn: number): Promise<void> {
    const program = findProgram(wanted, this.opts.allowed());
    if (!program) throw new Blocked("control.note.programRefused", { name: wanted.slice(0, 200) });
    this.name = program.name;
    this.waiting = "";
    if (program.path && !this.opts.exists(program.path)) throw new Blocked("control.note.programMissing", { name: program.name });
    this.check(turn);
    if (!(await this.d.launch({ path: program.path, app: program.app }).catch(() => false))) throw new Blocked("control.note.programStart", { name: program.name });
    const window = this.opts.windowMs ?? WINDOW_MS;
    const end = Date.now() + window;
    const attach = Date.now() + Math.min(ATTACH_MS, window / 2);
    while (!(await this.d.isOpen())) {
      this.check(turn);
      if (Date.now() > attach && (await this.d.attach())) return;
      if (Date.now() > end) throw new Blocked("control.note.programNoWindow", { name: program.name });
      await pause(250);
    }
  }

  private async look(): Promise<ProgramView> {
    const view = await this.d.look().catch(() => {
      throw this.silent();
    });
    if (!view) throw new Blocked("control.note.programGone", { name: this.name });
    this.seen = view.elements;
    this.waiting = "";
    return view;
  }

  private silent(): Blocked {
    return this.waiting ? new Blocked("control.note.programDialog", { title: this.waiting }) : new Blocked("control.note.programSilent", { name: this.name });
  }

  /** The windows stopped changing: the same text twice in a row. */
  private async settle(): Promise<ProgramView | null> {
    let last: string | null = null;
    for (let i = 0; ; i++) {
      const view = await this.d.look().catch(() => {
        throw this.silent();
      });
      const text = view ? view.text : "";
      if (text === last || i === 12) return view;
      last = text;
      await pause(300);
    }
  }

  private async locate(c: StepCommand, target: string, ask: Ask, turn: number, fits: (e: ElementInfo) => boolean = () => true): Promise<number> {
    let why = "";
    for (let round = 0; round < 2; round++) {
      let view: ProgramView | null = null;
      for (let i = 0; i < 8; i++) {
        this.check(turn);
        view = await this.look();
        const { elements } = view;
        const same = sameName(elements, target, c.step.action).filter((x) => fits(elements[x]!));
        if (same.length === 1) return same[0]!;
        if (same.length > 1) break;
        await pause(300);
      }
      const answer = await ask(view!.title, view!.elements);
      this.check(turn);
      if (typeof answer.i === "number" && view!.elements[answer.i]) return answer.i;
      why = answer.why ?? "";
      await pause(1_000);
    }
    throw why ? new Blocked("", { why }) : new Blocked("control.note.programNotFound", { target });
  }

  private async press(i: number, action: ProgramAct, target: string, value?: string, secret = false): Promise<void> {
    const result = await this.d.act(i, action, value, secret).catch(() => {
      throw this.silent();
    });
    if (result === "waiting") {
      this.waiting = (await this.d.title().catch(() => "")) || this.name;
      return;
    }
    if (result === "password") throw new Blocked("control.note.programPassword");
    if (result === "untyped") throw new Blocked("control.note.programUntyped", { target });
    if (result !== "ok") throw new Blocked(result === "disabled" ? "control.note.programDisabled" : "control.note.programCannot", { target });
  }

  private async act(c: StepCommand, ask: Ask, turn: number): Promise<void> {
    const { action, target, value } = c.step;
    // Enter in a named field is the one key a path may press: it is how a message is sent
    if (action === "key" && target && value.trim().toLocaleLowerCase() === "enter") {
      const field = await this.locate({ ...c, step: { ...c.step, action: "type" } }, target, ask, turn);
      const pressed = await this.d.enter(field).catch(() => "gone");
      if (pressed !== "ok") throw new Blocked("control.note.programUntyped", { target });
      return;
    }
    if (BY_HAND.has(action)) throw new Blocked("control.note.programByHand");
    if (action === "move_mouse") {
      if (!isShape(value)) throw new Blocked("control.note.shape", { value: value.slice(0, 40) });
      const over = target ? await this.locate(c, target, ask, turn) : null;
      const moved = await this.d.move(over, value).catch(() => "gone");
      if (moved !== "ok") throw new Blocked("control.note.programCannot", { target });
      return;
    }
    if (action === "select") {
      const list = await this.locate(c, target, ask, turn);
      const drops = this.seen[list]?.role === "select";
      if (drops) {
        // older programs do not open their lists on request, but take the value itself: it counts only when it stays
        const chosen = (e?: ElementInfo) => e?.state.toLocaleLowerCase().endsWith(`value: ${value.trim().toLocaleLowerCase()}`) ?? false;
        if (chosen(this.seen[list])) return;
        if ((await this.d.act(list, "type", value).catch(() => "gone")) === "ok") {
          await pause(150);
          await this.look();
          if (chosen(this.seen[list])) return;
        }
        await this.press(await this.locate(c, target, ask, turn), "expand", target);
      }
      const option = { ...c, step: { ...c.step, action: "click", target: value } };
      const entry = (e: ElementInfo) => e.role !== "text field" && e.role !== "select";
      await this.press(await this.locate(option, value, ask, turn, entry), "click", value);
      if (drops) {
        // some lists stay open after a choice made this way
        await this.look();
        const [same] = sameName(this.seen, target, "click").filter((i) => this.seen[i]!.state.includes("expanded"));
        if (same !== undefined) await this.d.act(same, "collapse").catch(() => {});
      }
      return;
    }
    if (action === "type") {
      const where = c.step.secret_where;
      if (where) {
        // a saved password goes only to the program it was recorded in
        const meant = findProgram(where, this.opts.allowed());
        if (!meant || meant.name !== this.name) throw new Blocked("control.note.secretPlace", { where });
      }
      return this.press(await this.locate(c, target, ask, turn), "type", target, value, Boolean(where));
    }
    // „File > Save as” is a way through a menu
    const way = nameIn(target).split(/\s*(?:>|→|»)\s*/).filter(Boolean);
    for (const [n, part] of way.entries()) {
      const last = n === way.length - 1;
      const step = way.length > 1 ? { ...c, step: { ...c.step, target: part } } : c;
      await this.press(await this.locate(step, way.length > 1 ? part : target, ask, turn), last && action === "double_click" ? "open" : "click", part);
    }
  }

  private async read(c: StepCommand, ask: Ask, turn: number): Promise<string> {
    const { target } = c.step;
    const i = await this.locate(c, target, ask, turn);
    const text = await this.d.read(i).catch(() => {
      throw this.silent();
    });
    if (text === null) throw new Blocked("control.note.password");
    if (!text) throw new Blocked("control.note.nothingToRead", { target });
    return text;
  }

  /** Puts the program in front, for a person who watches. */
  async show(): Promise<void> {
    await this.driver?.show().catch(() => {});
  }

  private async shot(): Promise<string | undefined> {
    const picture = await this.d.shot().catch(() => null);
    return picture ? this.opts.encode(picture) : undefined;
  }

  async run(c: StepCommand, ask: Ask, say: (b: Blocked) => string): Promise<StepOutcome> {
    const turn = this.turn;
    try {
      if (c.step.action === "look") {
        if (c.step.program) await this.launch(c.step.program, turn);
        const view = await this.settle();
        if (!view) throw new Blocked("control.note.programGone", { name: this.name });
        return { page: { url: this.name, title: view.title, text: view.text }, elements: view.elements };
      } else if (c.step.action === "open" && c.step.program) {
        await this.launch(c.step.program, turn);
      } else if (CHECKS.has(c.step.action)) {
        const view = await this.settle();
        // a program that closed itself is also something a check can see
        const text = view?.text ?? `[window] ${say(new Blocked("control.note.programGone", { name: this.name }))}`;
        return { page: { url: this.name, title: view?.title ?? "", text }, shot: await this.shot() };
      } else if (c.step.action === "read") {
        const output = await this.read(c, ask, turn);
        return { result: "ok", output, shot: await this.shot() };
      } else await this.act(c, ask, turn);
      // what the press did is on the picture, the next step finds out whether the program answers
      if (!this.waiting) await this.settle();
      return { result: "ok", shot: await this.shot() };
    } catch (err) {
      const blocked = err instanceof Blocked ? err : new Blocked("control.note.programCannot", { target: c.step.target || (c.step.secret_where ? "" : c.step.value) });
      return { result: "blocked", note: say(blocked), shot: this.driver ? await this.shot() : undefined };
    }
  }
}
