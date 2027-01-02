import { hostAllowed } from "@shared/control";
import type { TextKey } from "@shared/i18n";
import type { BrowserContext, ElementHandle, Frame, Page } from "playwright-core";
import type { StepCommand } from "./channel";
import { forgetSite, WebRecorder, type Recorded } from "./webRecorder";
import { isShape, trail } from "./mouse";
import { COLLECT, PAGE_TEXT, keyName, sameName, type ElementInfo, nameIn } from "./page";

/** What goes back to XBPM for one step. A check carries the page, XBPM decides whether it shows what it should. */
export interface StepOutcome {
  result?: "ok" | "blocked";
  note?: string;
  page?: { url: string; title: string; text: string };
  /** For AI that chooses the next step: what can be used on the screen. */
  elements?: ElementInfo[];
  shot?: string;
  /** What the step “read” selected. */
  output?: string;
}

/** A step that cannot be done. The text goes to the result, so it is meant for a person. */
export class Blocked extends Error {
  constructor(
    readonly key: TextKey | "",
    readonly params: Record<string, string> = {},
  ) {
    super(key || params.why || "");
  }
}

export type Ask = (title: string, elements: ElementInfo[]) => Promise<{ i?: number | null; why?: string }>;

interface Found {
  handle: ElementHandle;
  info: ElementInfo;
}

const OPEN_MS = 25_000;
const ACT_MS = 8_000;
const CHECKS = new Set(["expect", "wait_for"]);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Chrome or Edge installed on this computer, in its own window and with its own profile (the person signs in there
 * once). It does not use the mouse and keyboard of the person and never touches their own browser.
 */
export class TestBrowser {
  private context: BrowserContext | null = null;
  private opening: Promise<BrowserContext> | null = null;
  private page: Page | null = null;
  private guard: string[] | null = null;
  /** A host the page went to although it is not on the list. */
  private stray: string | null = null;
  private dialogs: string[] = [];
  /** Changes when the person stops a test: a step already on its way must not touch the page any more. */
  private turn = 0;

  private recorder: WebRecorder | null = null;

  constructor(
    private readonly profile: string,
    private readonly opts: { headless?: boolean; changed?: () => void } = {},
  ) {}

  get isOpen(): boolean {
    return this.context !== null;
  }

  private async launch(): Promise<BrowserContext> {
    // loaded on first use: most people never turn Control on
    const { chromium } = await import("playwright-core");
    let failure: unknown;
    for (const channel of ["chrome", "msedge"]) {
      try {
        const context = await chromium.launchPersistentContext(this.profile, {
          channel,
          headless: this.opts.headless ?? false,
          viewport: this.opts.headless ? { width: 1280, height: 800 } : null,
          chromiumSandbox: true,
          acceptDownloads: false,
          args: ["--no-first-run", "--no-default-browser-check"],
        });
        context.on("close", () => {
          if (this.context !== context) return;
          this.context = null;
          this.page = null;
          this.opts.changed?.();
        });
        // only whole pages are checked: pictures, styles and scripts may come from other hosts
        await context.route("**/*", async (route) => {
          const request = route.request();
          if (!this.guard || !request.isNavigationRequest() || request.frame().parentFrame() || this.allowed(request.url())) return route.fallback();
          this.stray = hostOf(request.url());
          return route.abort("blockedbyclient");
        });
        return context;
      } catch (err) {
        failure = err;
        // another copy of the app may hold the profile, a second try with the other browser would not help then
        if (!/distribution|executable|not found/i.test(String(err))) break;
      }
    }
    throw new Blocked(/distribution|executable|not found/i.test(String(failure)) ? "control.note.noBrowser" : "control.note.browserFailed");
  }

  async open(): Promise<BrowserContext> {
    if (this.context) return this.context;
    this.opening ??= this.launch()
      .then((context) => {
        this.context = context;
        this.opts.changed?.();
        return context;
      })
      .finally(() => (this.opening = null));
    return this.opening;
  }

  /** The person records a path: they click in the test window and every action comes back. No list of hosts. */
  async record(address: string, fresh: boolean, emit: (e: Recorded) => void, closed: () => void): Promise<void> {
    await this.close();
    const context = await this.open();
    const recorder = new WebRecorder(context, emit);
    this.recorder = recorder;
    context.on("close", () => {
      if (this.recorder !== recorder) return;
      this.recorder = null;
      closed();
    });
    await recorder.start(address, fresh);
  }

  /** The next click chooses what should be seen instead of doing something. */
  async pick(): Promise<void> {
    await this.recorder?.pick(true);
  }

  /** Where the recorded window is now. */
  address(): string {
    return this.recorder?.address() ?? "";
  }

  /** Closes the window: the page script of the recording must not stay for the tests. */
  async stopRecording(): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) return;
    await recorder.flush();
    this.recorder = null;
    await this.close();
  }

  /** The window for the person: to sign in to the tested application. */
  async show(address: string): Promise<void> {
    const context = await this.open();
    const page = context.pages()[0] ?? (await context.newPage());
    if (address && page.url() === "about:blank") await page.goto(address, { timeout: OPEN_MS, waitUntil: "domcontentloaded" }).catch(() => {});
    await page.bringToFront();
  }

  async close(): Promise<void> {
    const context = this.context;
    this.context = null;
    this.page = null;
    await context?.close().catch(() => {});
  }

  /** Ends whatever the page is doing (the person stopped the test). */
  async drop(): Promise<void> {
    this.turn++;
    const page = this.page;
    this.page = null;
    this.guard = null;
    if (!page || page.isClosed()) return;
    // the last tab closes the whole browser and the person would have to sign in again
    if (page.context().pages().length < 2) await page.context().newPage().catch(() => {});
    await page.close().catch(() => {});
  }

  /** The test is over: the person may go anywhere in this window again. */
  release(): void {
    this.guard = null;
  }

  private allowed(url: string): boolean {
    return url === "about:blank" || hostAllowed(url, this.guard ?? []);
  }

  private follow(page: Page): void {
    this.page = page;
    page.on("dialog", (dialog) => {
      this.dialogs.push(dialog.message().slice(0, 500));
      // like a person who presses OK, otherwise the page waits forever
      void dialog.accept().catch(() => {});
    });
    page.on("popup", (popup) => this.follow(popup));
    page.on("close", () => {
      if (this.page === page) this.page = page.context().pages().at(-1) ?? null;
    });
  }

  /** Every point starts in a new tab, so nothing is left from the previous one. */
  private async fresh(): Promise<Page> {
    const context = await this.open();
    const before = this.page;
    this.dialogs = [];
    this.follow(await context.newPage());
    if (before && !before.isClosed()) await before.close().catch(() => {});
    return this.page!;
  }

  private current(): Page {
    if (!this.page || this.page.isClosed()) throw new Blocked("control.note.noPage");
    return this.page;
  }

  /** Stops on a host outside the list (a redirect is not seen by the route above). */
  private checkHost(): void {
    const url = this.page && !this.page.isClosed() ? this.page.url() : "about:blank";
    const outside = this.stray ?? (/^https?:/.test(url) && !this.allowed(url) ? hostOf(url) : null);
    this.stray = null;
    if (outside) throw new Blocked("control.note.host", { host: outside });
  }

  /** The page stopped changing: loaded, and its text is the same twice in a row. */
  private async settle(page: Page): Promise<void> {
    await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
    let last = "";
    for (let i = 0; i < 12; i++) {
      const text = String(await page.evaluate(PAGE_TEXT).catch(() => `?${i}`));
      if (text === last) return;
      last = text;
      await pause(300);
    }
  }

  private frames(page: Page): Frame[] {
    return page.frames().filter((f) => f === page.mainFrame() || this.allowed(f.url()));
  }

  private async elements(page: Page): Promise<Found[]> {
    const out: Found[] = [];
    for (const frame of this.frames(page)) {
      try {
        const both = await frame.evaluateHandle(COLLECT);
        const info = (await (await both.getProperty("info")).jsonValue()) as ElementInfo[];
        const handles = await (await both.getProperty("els")).getProperties();
        info.forEach((one, i) => {
          const handle = handles.get(String(i))?.asElement();
          if (handle) out.push({ handle: handle as ElementHandle, info: one });
        });
      } catch {
        // the frame went away while it was being read
      }
    }
    return out;
  }

  /** The element of a step: the only one with that exact name, otherwise XBPM picks one from the list (or none). */
  private async locate(page: Page, c: StepCommand, ask: Ask): Promise<Found> {
    let why = "";
    for (let round = 0; round < 2; round++) {
      let all: Found[] = [];
      for (let i = 0; i < 10; i++) {
        all = await this.elements(page);
        const same = sameName(all.map((x) => x.info), c.step.target, c.step.action);
        if (same.length === 1) return all[same[0]!]!;
        if (same.length > 1) break;
        await pause(350);
      }
      const answer = await ask(await page.title(), all.map((x) => x.info));
      const picked = typeof answer.i === "number" ? all[answer.i] : undefined;
      if (picked) return picked;
      why = answer.why ?? "";
      await pause(1_500);
    }
    throw why ? new Blocked("", { why }) : new Blocked("control.note.notFound", { target: c.step.target });
  }

  private async act(page: Page, c: StepCommand, ask: Ask): Promise<void> {
    const turn = this.turn;
    const find = async (command: StepCommand) => {
      const found = await this.locate(page, command, ask);
      if (turn !== this.turn) throw new Blocked("control.note.closed");
      return found;
    };
    const { action, target, value } = c.step;
    if (action === "key") {
      const key = keyName(value);
      if (target) await (await find(c)).handle.press(key, { timeout: ACT_MS });
      else await page.keyboard.press(key);
      return;
    }
    if (action === "move_mouse") return this.move(page, value, target ? (await find(c)).handle : null);
    const { handle, info } = await find(c);
    const wait = { timeout: ACT_MS };
    if (action === "type") {
      const where = c.step.secret_where;
      if (where) {
        // a saved password goes only to the host it was recorded on
        if (hostOf((await handle.ownerFrame())?.url() ?? page.url()) !== where) throw new Blocked("control.note.secretPlace", { where });
        await handle.evaluate((e) => (e as unknown as { setAttribute(name: string, value: string): void }).setAttribute("data-xbpm-secret", ""));
      } else if (info.role === "password field") throw new Blocked("control.note.password");
      if (info.role === "select") await handle.selectOption({ label: value }, wait);
      else await handle.fill(value, wait);
    } else if (action === "select") {
      if (info.role === "select") await handle.selectOption({ label: value }, wait);
      else {
        await handle.click(wait);
        await (await find({ ...c, step: { ...c.step, target: value, action: "click" } })).handle.click(wait);
      }
    } else if (action === "hover") await handle.hover(wait);
    else if (action === "double_click") await handle.dblclick(wait);
    else if (action === "right_click") await handle.click({ ...wait, button: "right" });
    else await handle.click(wait);
  }

  /** Selects the text of a field or of any element, as a person would with the mouse, and gives it back. */
  private async select(page: Page, c: StepCommand, ask: Ask): Promise<string> {
    const turn = this.turn;
    // a plain text is not among the controls, so its words are looked for first
    const words = page.getByText(nameIn(c.step.target), { exact: false });
    const listed = (await this.elements(page)).filter((x) => sameName([x.info], c.step.target, "click").length);
    let handle = !listed.length && (await words.count()) === 1 ? await words.elementHandle() : null;
    handle ??= (await this.locate(page, c, ask)).handle;
    if (turn !== this.turn) throw new Blocked("control.note.closed");
    const found = await handle.evaluate((node) => {
      const e = node as unknown as { value?: unknown; type?: string; innerText?: string; select?: () => void; ownerDocument: { createRange(): { selectNodeContents(n: unknown): void }; getSelection(): { removeAllRanges(): void; addRange(r: unknown): void } } };
      if (e.type === "password") return null;
      if (typeof e.value === "string" && e.select) {
        e.select();
        return e.value;
      }
      const range = e.ownerDocument.createRange();
      range.selectNodeContents(node);
      const selection = e.ownerDocument.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return e.innerText ?? "";
    });
    if (found === null) throw new Blocked("control.note.password");
    if (!found.trim()) throw new Blocked("control.note.nothingToRead", { target: c.step.target });
    return found.trim().slice(0, 2000);
  }

  /** Takes the mouse along a shape, over the element or over the middle of the page. */
  private async move(page: Page, value: string, handle: ElementHandle | null): Promise<void> {
    if (!isShape(value)) throw new Blocked("control.note.shape", { value: value.slice(0, 40) });
    let area = null;
    if (handle) {
      await handle.scrollIntoViewIfNeeded({ timeout: ACT_MS });
      area = await handle.boundingBox();
    }
    if (!area) {
      const size = page.viewportSize() ?? (await page.evaluate<{ width: number; height: number }>("({ width: innerWidth, height: innerHeight })"));
      area = { x: size.width * 0.2, y: size.height * 0.2, width: size.width * 0.6, height: size.height * 0.6 };
    }
    const [first, ...rest] = trail(value, area);
    await page.mouse.move(first!.x, first!.y);
    for (const point of rest) {
      // in steps and not at once, so the page sees the way and not only its ends
      await page.mouse.move(point.x, point.y, { steps: 8 });
      await pause(30);
    }
  }

  private async goTo(page: Page, url: string): Promise<void> {
    if (!/^https?:/i.test(url)) throw new Blocked("control.note.noAddress");
    if (!this.allowed(url)) throw new Blocked("control.note.host", { host: hostOf(url) });
    try {
      await page.goto(url, { timeout: OPEN_MS, waitUntil: "domcontentloaded" });
    } catch {
      this.checkHost();
      throw new Blocked("control.note.unreachable", { url: url.slice(0, 200) });
    }
  }

  /** The text of the page with the state of its fields, without which a check could not say what is ticked. */
  private async read(page: Page): Promise<StepOutcome["page"]> {
    const texts = await Promise.all(this.frames(page).map((f) => f.evaluate(PAGE_TEXT).catch(() => "")));
    const fields = (await this.elements(page)).filter((x) => x.info.state).map((x) => `${x.info.role} "${x.info.name}": ${x.info.state}`);
    const parts = [...this.dialogs.map((d) => `[dialog] ${d}`), ...texts, fields.length ? `[fields]\n${fields.join("\n")}` : ""];
    return { url: page.url(), title: await page.title(), text: parts.filter(Boolean).join("\n").slice(0, 20_000) };
  }

  private async shot(): Promise<string | undefined> {
    const page = this.page;
    // an empty tab proves nothing
    if (!page || page.isClosed() || page.url() === "about:blank") return undefined;
    try {
      const image = await page.screenshot({ type: "jpeg", quality: 65, timeout: 8_000, animations: "disabled", mask: [page.locator("input[type=password], [data-xbpm-secret]")] });
      return image.toString("base64");
    } catch {
      return undefined;
    }
  }

  /** Does one step. Throws only for errors of the program itself. */
  async run(c: StepCommand, hosts: string[], ask: Ask, say: (b: Blocked) => string): Promise<StepOutcome> {
    const turn = this.turn;
    this.guard = hosts;
    this.stray = null;
    try {
      const page = c.step.n === 1 ? await this.fresh() : this.current();
      if (turn !== this.turn) throw new Blocked("control.note.closed");
      if (c.step.fresh && c.step.url && this.allowed(c.step.url)) await forgetSite(page, c.step.url);
      if (c.step.action === "look") {
        if (c.step.url) await this.goTo(page, c.step.url);
        await this.settle(this.current());
        this.checkHost();
        const now = this.current();
        return { page: await this.read(now), elements: (await this.elements(now)).map((x) => x.info), shot: undefined };
      }
      if (CHECKS.has(c.step.action)) {
        await this.settle(page);
        this.checkHost();
        return { page: await this.read(this.current()), shot: await this.shot() };
      }
      if (c.step.action === "open" && c.step.url) await this.goTo(page, c.step.url);
      // a path that does not start with opening has nothing to click on yet
      else if (page.url() === "about:blank") throw new Blocked("control.note.noAddress");
      const output = c.step.action === "read" ? await this.select(page, c, ask) : undefined;
      if (output === undefined && c.step.action !== "open") await this.act(page, c, ask);
      await this.settle(this.current());
      this.checkHost();
      return { result: "ok", shot: await this.shot(), ...(output === undefined ? {} : { output }) };
    } catch (err) {
      let blocked = err instanceof Blocked ? err : null;
      if (!blocked) {
        try {
          this.checkHost();
        } catch (host) {
          blocked = host as Blocked;
        }
      }
      if (blocked?.key === "control.note.host") this.opts.changed?.();
      blocked ??= new Blocked(this.context ? "control.note.cannotAct" : "control.note.closed", { target: c.step.target || (c.step.secret_where ? "" : c.step.value) });
      return { result: "blocked", note: say(blocked), shot: await this.shot() };
    }
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host || url.slice(0, 100);
  } catch {
    return url.slice(0, 100);
  }
}
