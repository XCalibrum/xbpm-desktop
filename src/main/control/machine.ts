import type { Ask, Blocked, StepOutcome, TestBrowser } from "./browser";
import type { StepCommand } from "./channel";
import type { TestPrograms } from "./programs";

/** Sends every step to the test browser or to the tested program, whichever the path opened last. */
export class TestMachine {
  private where: "page" | "program" = "page";
  /** The browser already has a tab for this point. */
  private paged = false;

  constructor(
    private readonly browser: Pick<TestBrowser, "run" | "drop" | "release" | "close">,
    private readonly programs: Pick<TestPrograms, "run" | "drop" | "reset" | "close" | "show">,
  ) {}

  async run(c: StepCommand, hosts: string[], ask: Ask, say: (b: Blocked) => string): Promise<StepOutcome> {
    if (c.step.n === 1) {
      this.where = "page";
      this.paged = false;
      await this.programs.reset();
    }
    if (["open", "look"].includes(c.step.action) && (c.step.program || c.step.url)) this.where = c.step.program ? "program" : "page";
    if (this.where === "program") return this.programs.run(c, ask, say);
    // the browser opens a tab for the first step, which here may come after the steps in a program
    const step = this.paged ? c.step : { ...c.step, n: 1 };
    this.paged = true;
    return this.browser.run({ ...c, step }, hosts, ask, say);
  }

  /** Brings what is tested in front, for a person who watches. */
  async show(): Promise<void> {
    if (this.where === "program") await this.programs.show();
  }

  async drop(): Promise<void> {
    await Promise.all([this.programs.drop(), this.browser.drop()]);
  }

  /** The test went to its end: programs it started do not stay behind. A page stays to be looked at. */
  async end(): Promise<void> {
    await this.programs.reset();
  }

  release(): void {
    this.browser.release();
  }

  async close(): Promise<void> {
    await Promise.all([this.programs.close(), this.browser.close()]);
  }
}
