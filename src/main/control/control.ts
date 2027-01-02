import type { ControlResult, ControlRun, ControlState, ControlStatus } from "@shared/control";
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
}

type Channel = Pick<ControlChannel, "fingerprint" | "register" | "hello" | "next" | "alive" | "find" | "report" | "stop" | "auto">;
type Browser = Pick<TestBrowser, "run" | "drop" | "release" | "close"> & { /** The test went to its end. */ end(): Promise<void> };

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

  constructor(
    private readonly connect: () => Promise<Channel>,
    private readonly browser: Browser,
    private readonly name: string,
    private readonly events: ControlEvents,
  ) {}

  state(): Omit<ControlState, "enabled" | "hosts" | "programs"> {
    return { status: this.status, fingerprint: this.channel?.fingerprint ?? "", rejected: this.rejected, rejectedProgram: this.rejectedProgram, run: this.run, last: this.last };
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
    if (!this.channel || (this.status !== "ready" && this.status !== "running")) throw new AppError("control.notReady");
    this.last = null;
    this.events.changed();
    await this.channel.auto(goal, target);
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
      for (let attempt = 1; !stopped; attempt++) {
        const outcome = await Promise.race([ended, this.step(c)]);
        if (!outcome || stopped) break;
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

export function statusOf(err: unknown): ControlStatus {
  if (!(err instanceof AppError)) return "offline";
  if (err.code === "scope" || err.code === "signedOut") return "consent";
  if (err.code === "control.changed") return "changed";
  // no add-on, turned off or no permission
  if (err.code === "server.message" && ["not_found", "forbidden"].includes(err.params.code ?? "")) return "missing";
  return "offline";
}
