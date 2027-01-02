/**
 * A path the person records by hand: they use the tested application, every action becomes a step, they remove what is
 * not needed and send the rest to Tester. AI takes no part.
 */
import { findProgram, hostAllowed, type ControlProgram, type RecordedStep, type Recording, type RecordingPayload } from "@shared/control";
import { AppError } from "../errors";
import type { ProgramEvent } from "./programDriver";
import type { Driver } from "./programProcess";
import type { Recorded } from "./webRecorder";

export const MAX_STEPS = 60;
export const MAX_POINTS = 50;
const SAMPLE_MS = 30;
/** Names of fields whose content is sensitive, also when they are not password fields. */
const SECRET = /passw|has[łl]o|pesel|cvv|cvc|numer karty|card ?number|iban|token|secret|\bpin\b/i;

type Step = Recording["points"][number]["steps"][number];

export interface RecorderBrowser {
  record(address: string, fresh: boolean, emit: (e: Recorded) => void, closed: () => void): Promise<void>;
  pick(): Promise<void>;
  address(): string;
  stopRecording(): Promise<void>;
}

export interface RecorderOptions {
  browser: RecorderBrowser;
  driver: () => Driver;
  programs: () => ControlProgram[];
  hosts: () => string[];
  /** Default name of the n-th point. */
  pointName: (n: number) => string;
  changed: () => void;
}

const quoted = (x: string) => (/[„“”"«»]/.test(x) ? x : `„${x}”`);

export class Recorder {
  private kind: Recording["kind"] = "web";
  private place = "";
  private on = false;
  private picking = false;
  private sensitive = "";
  private points: { title: string; steps: Step[] }[] | null = null;
  private sent: Recording["sent"];
  private visited = new Set<string>();
  private next = 1;
  private driver: Driver | null = null;
  /** The last click, to join opening a list and choosing from it. */
  private clicked: { role: string; step: Step } | null = null;

  constructor(private readonly opts: RecorderOptions) {}

  get active(): boolean {
    return this.on;
  }

  /** What the panel shows. Secret values stay here. */
  view(): Recording | null {
    if (!this.points) return null;
    const hosts = this.opts.hosts();
    return {
      kind: this.kind,
      place: this.place,
      on: this.on,
      picking: this.picking,
      sensitive: this.sensitive,
      sent: this.sent,
      hosts: [...this.visited].filter((h) => !hostAllowed(`https://${h}`, hosts) && !hostAllowed(`http://${h}`, hosts)),
      points: this.points.map((p) => ({
        title: p.title,
        steps: p.steps.map((s) => (s.secret ? { ...s, value: s.value ? "••••••" : "", missing: !s.value } : { ...s })),
      })),
    };
  }

  private reset(kind: Recording["kind"], place: string): void {
    this.kind = kind;
    this.place = place;
    this.points = [{ title: this.opts.pointName(1), steps: [] }];
    this.visited = new Set();
    this.sensitive = "";
    this.picking = false;
    this.sent = undefined;
    this.clicked = null;
  }

  async startWeb(address: string, fresh: boolean): Promise<void> {
    if (this.on) throw new AppError("control.recording");
    this.reset("web", address);
    this.on = true;
    try {
      await this.opts.browser.record(address, fresh, (e) => this.take(e), () => this.ended());
    } catch (err) {
      await this.discard();
      throw err;
    }
    this.opts.changed();
  }

  async startProgram(name: string): Promise<void> {
    if (this.on) throw new AppError("control.recording");
    const program = findProgram(name, this.opts.programs());
    if (!program) throw new AppError("control.where");
    this.reset("program", program.name);
    const driver = this.opts.driver();
    this.driver = driver;
    try {
      if (!(await driver.launch({ path: program.path, app: program.app }))) throw new AppError("control.programStart", { name: program.name });
      for (let i = 0; !(await driver.isOpen()); i++) {
        // a program that was already open shows no new window: after a second it is taken as it is
        if (i >= 4 && (await driver.attach())) break;
        if (i === 80) throw new AppError("control.programStart", { name: program.name });
        await new Promise((r) => setTimeout(r, 250));
      }
      // programs built on a browser tell what they show only after somebody has looked
      await driver.look().catch(() => null);
      await driver.watch();
    } catch (err) {
      await this.discard();
      throw err;
    }
    this.on = true;
    this.add({ action: "open", target: program.name, value: "", expected: "" });
    this.opts.changed();
    void this.listen(driver);
  }

  private async listen(driver: Driver): Promise<void> {
    while (this.on && this.driver === driver) {
      try {
        for (const e of await driver.sample()) this.heard(e);
      } catch {
        // a hung program or an ended process: what was recorded stays
        return this.ended();
      }
      await new Promise((r) => setTimeout(r, SAMPLE_MS));
    }
  }

  /** One thing the person did in a program. */
  heard(e: ProgramEvent): void {
    if (e.kind === "sensitive") return this.take({ kind: "sensitive", name: e.name });
    const name = e.name ? quoted(e.name) : `pole${e.window ? ` w ${quoted(e.window)}` : ""}`;
    if (e.kind === "password") {
      this.take({ kind: "sensitive", name });
      // asked for in the panel: a password field cannot be read and no keys are listened to
      this.add({ action: "type", target: name, value: "", expected: "", secret: true, where: this.place });
    } else if (e.kind === "typed") {
      const secret = SECRET.test(e.name);
      this.add({ action: "type", target: name, value: e.value, expected: "", ...(secret ? { secret: true, where: this.place } : {}) });
      if (e.enter) this.add({ action: "key", target: name, value: "Enter", expected: "" });
    } else if (e.button === "left") {
      if (e.double) this.add({ action: "double_click", target: name, value: "", expected: "" });
      else this.add({ action: "click", target: name, value: "", expected: "" }, e.role);
    }
    this.opts.changed();
  }

  /** One thing from the test browser. */
  take(e: Recorded): void {
    if (e.kind === "host") this.visited.add(e.host);
    else if (e.kind === "sensitive") this.sensitive = e.name;
    else {
      if (e.step.action === "expect") this.picking = false;
      this.add(e.step, e.role);
    }
    this.opts.changed();
  }

  /** Adds a step to the last point, joining what a person would call one action. */
  private add(step: RecordedStep, role = ""): void {
    const point = this.points?.at(-1);
    if (!point) return;
    const steps = point.steps;
    const last = steps.at(-1);
    const clicked = this.clicked;
    this.clicked = null;
    const replace = (n: number, made: RecordedStep) => {
      const added = { ...made, id: this.next++ };
      steps.splice(steps.length - n, n, added);
      return added;
    };
    if (step.action === "type" && last?.action === "type" && last.target === step.target) {
      // an empty password does not wipe the one already typed in the panel
      if (step.value) replace(1, step);
      return;
    }
    if (step.action === "double_click") {
      let same = 0;
      while (same < 2 && steps.at(-1 - same)?.action === "click" && steps.at(-1 - same)!.target === step.target) same++;
      replace(same, step);
      return;
    }
    if (step.action === "open" && last?.action === "open") return void replace(1, step);
    if (role === "option" && clicked?.role === "select" && last === clicked.step) {
      replace(1, { action: "select", target: last.target, value: step.target.replace(/^„|”$/g, ""), expected: "" });
      return;
    }
    if (steps.length >= MAX_STEPS) return;
    const added = replace(0, step);
    if (step.action === "click") this.clicked = { role, step: added };
  }

  /** What should be seen now. */
  check(text: string): void {
    const seen = text.trim().slice(0, 900);
    if (seen) this.add({ action: "expect", target: "", value: "", expected: seen });
    this.opts.changed();
  }

  async pick(): Promise<void> {
    if (!this.on || this.kind !== "web") return;
    this.picking = true;
    this.opts.changed();
    await this.opts.browser.pick();
  }

  /** The next point starts where the person is now, because a test begins every point anew. */
  newPoint(): void {
    const points = this.points;
    if (!points || points.length >= MAX_POINTS || !points.at(-1)!.steps.some((s) => s.action !== "open")) return;
    points.push({ title: this.opts.pointName(points.length + 1), steps: [] });
    const target = this.kind === "web" ? this.opts.browser.address() || this.place : this.place;
    this.add({ action: "open", target, value: "", expected: "" });
    this.opts.changed();
  }

  remove(point: number, id: number): void {
    const found = this.points?.[point];
    if (!found) return;
    found.steps = found.steps.filter((s) => s.id !== id);
    this.clicked = null;
    this.opts.changed();
  }

  removePoint(point: number): void {
    if (!this.points?.[point]) return;
    this.points.splice(point, 1);
    if (!this.points.length) this.points.push({ title: this.opts.pointName(1), steps: [] });
    this.opts.changed();
  }

  rename(point: number, title: string): void {
    const found = this.points?.[point];
    if (found) found.title = title.slice(0, 200);
    this.opts.changed();
  }

  /** A value typed in the panel: a password of a program, or a correction. Marks or unmarks it as secret. */
  edit(point: number, id: number, patch: { value?: string; secret?: boolean }): void {
    const step = this.points?.[point]?.steps.find((s) => s.id === id);
    if (!step) return;
    if (patch.value !== undefined) step.value = patch.value.slice(0, 1000);
    if (patch.secret !== undefined && step.action === "type") {
      // a recorded password is never shown again, so it cannot be turned into plain text
      if (!patch.secret && step.secret) step.value = "";
      step.secret = patch.secret;
      step.where = patch.secret ? step.where || this.whereOf(step) : undefined;
    }
    this.opts.changed();
  }

  private whereOf(step: Step): string {
    if (this.kind === "program") return this.place;
    const steps = this.points!.flatMap((p) => p.steps);
    const opened = steps.slice(0, steps.indexOf(step)).reverse().find((s) => s.action === "open");
    try {
      return new URL(opened?.target ?? this.place).host;
    } catch {
      return "";
    }
  }

  private ended(): void {
    if (!this.on) return;
    this.on = false;
    this.picking = false;
    this.opts.changed();
  }

  /** Ends the listening, what was recorded waits to be looked through. */
  async stop(): Promise<void> {
    if (!this.on) return;
    if (this.kind === "web") await this.opts.browser.stopRecording();
    else if (this.driver) {
      // the field the person is still in
      for (const e of await this.driver.sample().catch(() => [])) this.heard(e);
      await this.closeProgram();
    }
    this.ended();
  }

  private async closeProgram(): Promise<void> {
    const driver = this.driver;
    this.driver = null;
    if (!driver) return;
    await driver.unwatch().catch(() => {});
    // the program stays open, it may hold work of the person
    driver.dispose();
  }

  async discard(): Promise<void> {
    const web = this.kind === "web" && this.on;
    this.on = false;
    this.points = null;
    this.sent = undefined;
    if (web) await this.opts.browser.stopRecording().catch(() => {});
    await this.closeProgram().catch(() => {});
    this.opts.changed();
  }

  payload(name: string, testId: string): RecordingPayload {
    const points = (this.points ?? []).filter((p) => p.steps.some((s) => s.action !== "open"));
    if (!points.length) throw new AppError("control.recordEmpty");
    if (points.some((p) => p.steps.some((s) => s.secret && !s.value))) throw new AppError("control.recordPassword");
    return {
      name: name.trim().slice(0, 120),
      test_id: testId,
      context: this.place,
      points: points.map((p, i) => ({
        title: p.title.trim() || this.opts.pointName(i + 1),
        steps: p.steps.map(({ id: _id, missing: _missing, ...s }) => s),
      })),
    };
  }

  /** XBPM has it: the values, passwords among them, are forgotten here. */
  done(link: string, added: number): void {
    this.sent = { link, added };
    this.points = [];
    this.opts.changed();
  }
}
