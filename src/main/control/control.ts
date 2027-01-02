import type { ControlResult, ControlRun, ControlState, ControlStatus, RecordingPayload, RemarkResult, SavedTarget, SavedTests } from "@shared/control";
import type { TextKey } from "@shared/i18n";
import { AppError } from "../errors";
import type { Blocked, StepOutcome, TestBrowser } from "./browser";
import type { ControlChannel, MachineStatus, StepCommand } from "./channel";

const RETRY_MS = 10_000;
const PENDING_MS = 4_000;
const ALIVE_MS = 2_000;
/** XBPM looks at a page up to three times, each time a bit later. */
const AGAIN_MS = [1_500, 3_000, 5_000];

export interface ControlEvents {
  changed: () => void;
  /** A test has just started on this computer. */
  started: (run: ControlRun) => void;
  /** A test on this computer has ended. */
  done?: (result: ControlResult) => void;
  say: (key: TextKey, params: Record<string, string>) => string;
  hosts: () => string[];
  /** The person records a path: the test browser is theirs, no step runs. */
  recording?: () => boolean;
  /** A step begins or ends: while it is done the app keeps out of the way. */
  acting?: (on: boolean) => void;
}

type Channel = Pick<ControlChannel, "fingerprint" | "register" | "hello" | "next" | "alive" | "find" | "report" | "stop" | "auto" | "remark" | "tests" | "start" | "record">;
type Browser = Pick<TestBrowser, "run" | "drop" | "release" | "close"> & { /** The test went to its end. */ end(): Promise<void>; /** Puts what is tested in front. */ show?(): Promise<void> };

/** Runs tests of XBPM on this computer, one step at a time, only while the person keeps it turned on. */
export class Control {
  private status: ControlStatus = "off";
  private run: ControlRun | null = null;
  private runId = "";
  private last: ControlResult | null = null;
  private rejected: string | null = null;
  private rejectedProgram: string | null = null;
  private turn = 0;
  private channel: Channel | null = null;
  private wake: (() => void) | null = null;
  private stopStep: (() => void) | null = null;
  private stepping = false;
  /** Seconds before every step, for watching. Zero: no waiting. */
  private pace = 0;
  /** The step being done, for a remark of the person. */
  private command: StepCommand | null = null;
  /** Lets the step that waits for the person run. */
  private go: (() => void) | null = null;

  constructor(
    private readonly connect: () => Promise<Channel>,
    private readonly browser: Browser,
    private readonly name: string,
    private readonly events: ControlEvents,
  ) {}

  state(): Omit<ControlState, "enabled" | "hosts" | "programs"> {
    return { status: this.status, fingerprint: this.channel?.fingerprint ?? "", rejected: this.rejected, rejectedProgram: this.rejectedProgram, run: this.run, stepping: this.stepping, pace: this.pace, last: this.last };
  }

  get on(): boolean {
    return this.status !== "off";
  }

  private set(status: ControlStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.events.changed();
  }

  /** Connects once and reports what came out of it. Work goes on in the background. */
  async start(): Promise<void> {
    const turn = ++this.turn;
    this.set("starting");
    const status = await this.register();
    if (turn !== this.turn) return;
    void this.loop(turn, status);
  }

  /** Turned on already (after a restart or a sign in): problems show up as the status. */
  resume(): void {
    const turn = ++this.turn;
    this.set("starting");
    void this.loop(turn, null);
  }

  private async register(): Promise<MachineStatus> {
    const channel = await this.connect();
    this.channel = channel;
    return channel.register(this.name);
  }

  /** Turned off, signed out or quitting: nothing more is done on this computer. */
  async stop(): Promise<void> {
    const wasRunning = this.run !== null;
    this.turn++;
    this.wake?.();
    this.stopStep?.();
    this.run = null;
    this.set("off");
    if (wasRunning) await this.channel?.stop().catch(() => {});
    await this.browser.close();
  }

  /** The person ends the tests of this computer, Control stays on. */
  async stopRun(): Promise<void> {
    this.stopStep?.();
    await this.channel?.stop();
  }

  /** The person asks for a test in their own words. It waits for the ones this computer already has. */
  async auto(goal: string, target: { url: string } | { program: string }): Promise<void> {
    const channel = this.ready();
    this.last = null;
    this.events.changed();
    await channel.auto(goal, target);
  }

  async tests(): Promise<SavedTests> {
    const { tests, suites, editable } = await this.ready().tests();
    if (!tests || !suites) throw new AppError("control.oldTester");
    return { tests, suites, editable };
  }

  /** What the person recorded goes to XBPM. */
  async record(payload: RecordingPayload): Promise<{ added: number; link: string }> {
    return this.ready().record(payload);
  }

  /** A saved test or suite the person chose here. It waits for the ones this computer already has. */
  async runSaved(target: SavedTarget): Promise<void> {
    const channel = this.ready();
    this.last = null;
    this.events.changed();
    await channel.start(target);
  }

  private ready(): Channel {
    if (!this.channel || (this.status !== "ready" && this.status !== "running")) throw new AppError("control.notReady");
    return this.channel;
  }

  setStepping(on: boolean): void {
    this.stepping = on;
    if (!on) this.go?.();
    this.events.changed();
  }

  setPace(seconds: number): void {
    this.pace = Number.isFinite(seconds) ? Math.min(60, Math.max(0, Math.round(seconds))) : 0;
    // a countdown under way ends at once when the slow run is turned off
    if (!this.pace && !this.stepping) this.go?.();
    this.events.changed();
  }

  /** The person lets the waiting step run. Not while XBPM is correcting it. */
  next(): void {
    if (!this.run?.waiting?.correcting) this.go?.();
  }

  /** Saved with the test at once, so it stays also when the test is stopped. The waiting step comes back corrected. */
  async remark(text: string): Promise<RemarkResult> {
    const said = text.trim();
    if (!said) return { fixed: false };
    const c = this.command;
    if (!this.run || !c || !this.channel) throw new AppError("control.notReady");
    this.correcting(true);
    try {
      const answer = await this.channel.remark(c, said);
      if (!answer.go) throw new AppError("control.notReady");
      if (answer.step) {
        Object.assign(c.step, answer.step);
        if (this.command === c && this.run?.waiting) this.run = { ...this.run, stepN: c.step.n, stepOf: c.step.of, waiting: { ...shown(c), correcting: true } };
      }
      return { fixed: answer.fixed === true, why: answer.why };
    } finally {
      this.correcting(false);
    }
  }

  private correcting(on: boolean): void {
    if (!this.run?.waiting) return;
    this.run = { ...this.run, waiting: { ...this.run.waiting, correcting: on } };
    this.events.changed();
  }

  /**
   * Step by step, or a slow run: shows what comes next and waits, for the person or for the clock. Looking at the screen
   * changes nothing, so it does not wait.
   */
  private async hold(c: StepCommand, ended: Promise<null>): Promise<void> {
    if ((!this.stepping && !this.pace) || c.step.action === "look" || !this.run) return;
    let left = this.pace;
    const show = () => {
      if (!this.run) return;
      this.run = { ...this.run, waiting: { ...shown(c), ...this.run.waiting, ...(this.stepping ? { in: undefined } : { in: left }) } };
      this.events.changed();
    };
    this.run = { ...this.run, waiting: undefined };
    show();
    const released = new Promise<void>((done) => (this.go = done));
    // turning on step by step during a countdown stops the clock
    const clock = setInterval(() => {
      // the clock stands while XBPM corrects the step after a remark
      if (!this.stepping && !this.run?.waiting?.correcting && --left <= 0) this.go?.();
      else show();
    }, 1_000);
    try {
      await Promise.race([ended, released]);
    } finally {
      clearInterval(clock);
      this.go = null;
    }
    if (!this.run) return;
    this.run = { ...this.run, waiting: undefined };
    this.events.changed();
  }

  forgetRejected(): void {
    this.rejected = null;
    this.rejectedProgram = null;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((done) => {
      const timer = setTimeout(done, ms);
      this.wake = () => {
        clearTimeout(timer);
        done();
      };
    });
  }

  private async loop(turn: number, first: MachineStatus | null): Promise<void> {
    let status = first;
    while (turn === this.turn) {
      try {
        // after a lost connection the computer introduces itself again
        status ??= await this.register();
        if (turn !== this.turn) return;
        if (status !== "approved") {
          this.finished();
          this.set(status);
          await this.sleep(PENDING_MS);
          if (turn !== this.turn) return;
          status = (await this.channel!.hello()).status;
          continue;
        }
        if (this.status !== "running") this.set("ready");
        if (this.events.recording?.()) {
          await this.sleep(1_000);
          continue;
        }
        const answer = await this.channel!.next();
        if (turn !== this.turn) return;
        status = answer.status;
        if (answer.command) await this.work(answer.command);
        else this.finished();
      } catch (err) {
        if (turn !== this.turn) return;
        status = null;
        this.finished();
        const after = statusOf(err);
        this.set(after);
        // these need the person, asking again would not change anything
        if (after === "consent" || after === "changed") return;
        await this.sleep(RETRY_MS);
      }
    }
  }

  private finished(): void {
    if (!this.run) return;
    this.browser.release();
    this.run = null;
    this.runId = "";
    if (this.status === "running") this.status = "ready";
    this.events.changed();
  }

  private async work(c: StepCommand): Promise<void> {
    const first = c.run_id !== this.runId;
    this.runId = c.run_id;
    this.command = c;
    this.run = { test: c.test, startedBy: c.started_by, point: c.point.title, pointN: c.point.n, pointOf: c.point.of, stepN: c.step.n, stepOf: c.step.of, looking: c.step.action === "look" };
    this.status = "running";
    if (first) this.events.started(this.run);
    this.events.changed();

    const channel = this.channel!;
    let stopped = false;
    // XBPM drops the token together with the result, so a question sent just before it would look like a stop
    let reporting = false;
    let over = false;
    const ended = new Promise<null>((done) => {
      this.stopStep = () => {
        stopped = true;
        done(null);
      };
    });
    // stopping in XBPM ends the step at once, not after it
    const watch = setInterval(() => {
      void channel.alive(c).then(
        (go) => go || reporting || this.stopStep?.(),
        () => {}, // a lost question is not a stop
      );
    }, ALIVE_MS);
    try {
      // a step handed over just as the person started to record waits for them
      while (!stopped && this.events.recording?.()) await Promise.race([ended, this.sleep(500)]);
      await this.hold(c, ended);
      for (let attempt = 1; !stopped; attempt++) {
        this.events.acting?.(true);
        const outcome = await Promise.race([ended, this.step(c)]).finally(() => this.events.acting?.(false));
        if (!outcome || stopped) break;
        // a picture nobody asked for does not leave the computer
        if (c.step.shot === false && outcome.result === "ok") delete outcome.shot;
        // watching a slow run: what the step did stays on the screen
        if (this.pace) await this.browser.show?.();
        reporting = true;
        const answer = await Promise.race([ended, channel.report(c, { ...outcome, attempt })]);
        if (!answer?.again) {
          if (answer && !answer.go) stopped = true;
          if (answer?.finished) {
            over = true;
            if (answer.summary) {
              this.last = { test: c.test, ...answer.summary };
              this.events.done?.(this.last);
            }
          }
          break;
        }
        reporting = false;
        await Promise.race([ended, this.sleep(AGAIN_MS[attempt - 1] ?? 5_000)]);
      }
    } finally {
      clearInterval(watch);
      this.stopStep = null;
    }
    if (stopped) await this.browser.drop();
    // the sign on the screen goes away with the test, not after the next question for work
    if (stopped || over) this.finished();
    if (over && !stopped) await this.browser.end();
  }

  private step(c: StepCommand): Promise<StepOutcome> {
    return this.browser.run(
      c,
      this.events.hosts(),
      (title, elements) => this.channel!.find(c, title, elements),
      (b: Blocked) => {
        if (b.key === "control.note.host") this.rejected = b.params.host ?? null;
        if (b.key === "control.note.programRefused") this.rejectedProgram = b.params.name ?? null;
        return b.key ? this.events.say(b.key, b.params) : (b.params.why ?? "");
      },
    );
  }
}

/** The waiting step in the words the person sees. */
function shown({ step: { action, target, value: typed, expected, secret_where } }: StepCommand): { action: string; target: string } {
  const value = secret_where ? "••••••" : typed;
  return { action, target: (value && target ? `„${value}” (${target})` : target || value || expected).slice(0, 200) };
}

export function statusOf(err: unknown): ControlStatus {
  if (!(err instanceof AppError)) return "offline";
  if (err.code === "scope" || err.code === "signedOut") return "consent";
  if (err.code === "control.changed") return "changed";
  // no add-on, turned off or no permission
  if (err.code === "server.message" && ["not_found", "forbidden"].includes(err.params.code ?? "")) return "missing";
  return "offline";
}
