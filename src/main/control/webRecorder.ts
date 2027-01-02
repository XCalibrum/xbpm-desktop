/**
 * Records what the person does in the test browser: every click, typed text and choice becomes a step of Tester, in the
 * same words the test later looks for. The page script is a string, because it runs inside the page and not here.
 */
import type { BrowserContext, Page } from "playwright-core";
import type { RecordedStep } from "@shared/control";
import { NAMING } from "./page";

export type Recorded =
  | { kind: "step"; step: RecordedStep; /** What was clicked, to join opening a list and choosing from it. */ role?: string }
  /** The person came to a field with a password or other sensitive data. */
  | { kind: "sensitive"; name: string }
  | { kind: "host"; host: string };

type FromPage = Recorded | { kind: "hello" } | { kind: "picked"; step: RecordedStep };

/** What the person reads in the page itself. */
export interface RecorderTexts {
  badge: string;
  sensitive: string;
  picking: string;
}

const DEFAULT_TEXTS: RecorderTexts = {
  badge: "● XBPM nagrywa",
  sensitive: "Uwaga: to, co wpiszesz w to pole, zostanie przechwycone i zapisane w teście (zaszyfrowane).",
  picking: "Kliknij to, co ma być widać",
};

const BINDING = "__xbpmRecord";
/** A page that changes this long after the last action was opened by the person, not by the action. */
const BY_ITSELF_MS = 4_000;

export function pageScript(texts: RecorderTexts): string {
  return `(() => {
  if (window.__xbpmRecording) return;
  window.__xbpmRecording = true;
  const TEXTS = ${JSON.stringify(texts)};
${NAMING}
  let picking = false;
  let enterAt = 0;
  const send = (e) => { try { const p = window.${BINDING}(e); if (p && p.catch) p.catch(() => {}); return p; } catch {} };
  const quoted = (x) => (/[„“”"«»]/.test(x) ? x : "„" + x + "”");
  /** The name of an element, with its surroundings when the page has more of them with this name. */
  const label = (el) => {
    const own = name(el).slice(0, 120);
    const around = near(el);
    if (!own) return (role(el) + (around ? " w " + quoted(around) : "")).slice(0, 300);
    let same = 0;
    for (const other of document.querySelectorAll(SELECTOR)) if (name(other).slice(0, 120) === own && other.getClientRects().length) same++;
    return same > 1 && around && around !== own ? quoted(own) + " (" + around + ")" : quoted(own);
  };
  const SECRET = /passw|has[łl]o|pesel|cvv|cvc|numer karty|card ?number|iban|token|secret|\\bpin\\b/i;
  const secretField = (el) =>
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      ? el.type === "password" || el.hasAttribute("data-xbpm-password") || /cc-|current-password|new-password|one-time-code/.test(el.getAttribute("autocomplete") || "") || SECRET.test([el.name, el.id, name(el)].join(" "))
      : false;
  const isText = (el) => el instanceof HTMLTextAreaElement || el.isContentEditable || (el instanceof HTMLInputElement && !/^(checkbox|radio|submit|button|reset|file|image|range|color|hidden)$/.test(el.type));
  const step = (action, target, value = "", extra = {}) => ({ action, target, value, expected: "", ...extra });

  // --- what the person sees: that it records, and the warning at a sensitive field
  let host = null, badge = null, warning = null;
  const overlay = () => {
    if (host || !document.documentElement) return;
    host = document.createElement("xbpm-recorder");
    host.style.cssText = "position:fixed;z-index:2147483647;left:0;right:0;top:0;pointer-events:none;display:block";
    const root = host.attachShadow({ mode: "closed" });
    const box = (text, css) => {
      const d = document.createElement("div");
      d.textContent = text;
      d.style.cssText = "font:600 13px/1.4 system-ui,sans-serif;color:#fff;border-radius:6px;padding:6px 12px;margin:6px auto;width:max-content;max-width:90%;box-shadow:0 2px 8px rgba(0,0,0,.4);" + css;
      root.appendChild(d);
      return d;
    };
    badge = box(TEXTS.badge, "background:#b91c1c;opacity:.85");
    warning = box("⚠ " + TEXTS.sensitive, "background:#b45309;display:none;font-size:15px");
    document.documentElement.appendChild(host);
  };
  const paint = () => {
    overlay();
    if (badge) badge.textContent = picking ? TEXTS.picking : TEXTS.badge;
  };
  let warned = null, hideAt = 0;
  const warn = (el) => {
    overlay();
    if (!warning) return;
    warning.style.display = "block";
    clearTimeout(hideAt);
    hideAt = setTimeout(() => (warning.style.display = "none"), 6000);
    if (warned !== el) {
      warned = el;
      send({ kind: "sensitive", name: label(el) });
    }
  };

  // --- typed text goes out once, when the person leaves the field or does something else
  const typed = new Map();
  const flush = () => {
    for (const [el, sent] of typed) {
      const value = el.isContentEditable ? el.innerText.trim() : el.value;
      if (value === sent.value) continue;
      sent.value = value;
      if (!value) continue;
      const secret = sent.secret || secretField(el);
      send({ kind: "step", step: step("type", sent.target, value.slice(0, 1000), secret ? { secret: true, where: location.host } : {}) });
    }
  };
  window.__xbpmFlush = flush;
  window.__xbpmPick = (on) => { picking = on; paint(); };

  const inOverlay = (e) => host && e.composedPath().includes(host);
  const touched = (e) => {
    const first = e.composedPath()[0];
    return first && first.nodeType === 1 ? first : null;
  };
  const control = (el) => el.closest(SELECTOR) || el;

  addEventListener("focusin", (e) => {
    const el = touched(e);
    if (!el || !isText(el)) return;
    // the name and the value from before the person typed anything
    if (!typed.has(el)) typed.set(el, { value: el.isContentEditable ? el.innerText.trim() : el.value, target: label(el), secret: secretField(el) });
    if (secretField(el)) {
      // stays a password also after the page shows it as plain text
      el.setAttribute("data-xbpm-password", "");
      warn(el);
    }
  }, true);
  addEventListener("input", (e) => {
    const el = touched(e);
    if (el && isText(el) && !typed.has(el)) typed.set(el, { value: "", target: label(el), secret: secretField(el) });
  }, true);
  addEventListener("focusout", flush, true);
  addEventListener("mouseover", (e) => {
    const el = touched(e);
    if (el && secretField(el)) warn(el);
  }, true);

  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"])
    addEventListener(type, (e) => {
      if (picking) { e.preventDefault(); e.stopImmediatePropagation(); }
      else if (type === "pointerdown") flush();
    }, true);

  addEventListener("click", (e) => {
    const first = touched(e);
    if (!first || inOverlay(e)) return;
    if (picking) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const seen = clean(first.innerText || (secretField(first) ? "" : first.value) || first.getAttribute("aria-label") || first.title).slice(0, 200);
      if (!seen) return;
      picking = false;
      paint();
      send({ kind: "picked", step: { action: "expect", target: "", value: "", expected: "Widać " + quoted(seen) } });
      return;
    }
    // Enter in a form presses its button by itself, the key is recorded already
    if (e.detail === 0 && Date.now() - enterAt < 500) return;
    const lab = first.closest("label");
    // a click on a label arrives again on its field
    if (lab && lab.control && lab.control !== first && !first.closest("button,a[href]")) return;
    const el = control(first);
    if (isText(el) || el.tagName === "SELECT" || el.tagName === "OPTION" || el === document.body || el === document.documentElement) return;
    flush();
    const custom = el.matches(SELECTOR);
    const target = custom ? label(el) : quoted(clean(el.innerText).slice(0, 80));
    if (target === "„”") return;
    send({ kind: "step", step: step("click", target), role: role(el) });
  }, true);

  addEventListener("dblclick", (e) => {
    const first = touched(e);
    if (!first || picking || inOverlay(e)) return;
    const el = control(first);
    if (isText(el)) return;
    send({ kind: "step", step: step("double_click", el.matches(SELECTOR) ? label(el) : quoted(clean(el.innerText).slice(0, 80))) });
  }, true);

  addEventListener("contextmenu", (e) => {
    const first = touched(e);
    if (!first || picking || inOverlay(e)) return;
    const el = control(first);
    const target = el.matches(SELECTOR) ? label(el) : quoted(clean(el.innerText).slice(0, 80));
    if (target !== "„”") send({ kind: "step", step: step("right_click", target) });
  }, true);

  addEventListener("change", (e) => {
    const el = touched(e);
    if (!el) return;
    if (el.tagName === "SELECT") {
      flush();
      send({ kind: "step", step: step("select", label(el), clean(el.selectedOptions[0]?.label).slice(0, 1000)) });
    } else if (isText(el)) flush();
  }, true);

  addEventListener("keydown", (e) => {
    const el = touched(e);
    if (!el || e.repeat || picking) return;
    const combo = (e.ctrlKey || e.metaKey) && e.key.length === 1 && !/^[acvxyz]$/i.test(e.key);
    const single = e.key === "Escape" || (e.key === "Enter" && !(el instanceof HTMLTextAreaElement) && !el.isContentEditable && !el.matches("button,a[href]"));
    if (!combo && !single && !/^F\\d+$/.test(e.key)) return;
    flush();
    if (e.key === "Enter") enterAt = Date.now();
    const keys = [e.ctrlKey ? "Ctrl" : "", e.metaKey ? "Win" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", e.key].filter(Boolean).join("+");
    send({ kind: "step", step: step("key", isText(el) ? label(el) : "", keys) });
  }, true);

  addEventListener("pagehide", flush, true);
  const ready = () => {
    paint();
    const answer = send({ kind: "hello" });
    if (answer && answer.then) answer.then((a) => { picking = !!(a && a.picking); paint(); }, () => {});
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready);
  else ready();
})();`;
}

/** Signs out of one site: its cookies and what its pages have stored. Other sites keep their sign in. */
export async function forgetSite(page: Page, address: string): Promise<void> {
  try {
    const { origin, hostname } = new URL(address);
    const parts = hostname.split(".");
    const domains = new Set([hostname, `.${hostname}`]);
    for (let i = 1; i < parts.length - 1; i++) domains.add(`.${parts.slice(i).join(".")}`);
    for (const domain of domains) await page.context().clearCookies({ domain });
    const session = await page.context().newCDPSession(page);
    await session.send("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage,indexeddb,service_workers,cache_storage" });
    await session.detach();
  } catch {
    // a browser that cannot forget: the test then says that it does not find the sign in
  }
}

export class WebRecorder {
  private picking = false;
  private page: Page | null = null;
  private acted = 0;
  private url = "";

  constructor(
    private readonly context: BrowserContext,
    private readonly emit: (e: Recorded) => void,
    private readonly texts: RecorderTexts = DEFAULT_TEXTS,
  ) {}

  async start(address: string, fresh: boolean): Promise<void> {
    await this.context.exposeBinding(BINDING, (_source, e: FromPage) => this.take(e));
    await this.context.addInitScript(pageScript(this.texts));
    const before = this.context.pages();
    const page = await this.context.newPage();
    for (const old of before) await old.close().catch(() => {});
    this.follow(page);
    this.context.on("page", (p) => this.follow(p));
    if (fresh) await forgetSite(page, address);
    this.acted = Date.now();
    this.url = address;
    this.emit({ kind: "step", step: { action: "open", target: address, value: "", expected: "" } });
    await page.goto(address, { waitUntil: "domcontentloaded", timeout: 25_000 });
  }

  private follow(page: Page): void {
    this.page = page;
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame() || !/^https?:/.test(frame.url())) return;
      const url = frame.url();
      this.emit({ kind: "host", host: new URL(url).host });
      if (url !== this.url && Date.now() - this.acted > BY_ITSELF_MS) this.emit({ kind: "step", step: { action: "open", target: url, value: "", expected: "" } });
      this.url = url;
    });
    page.on("close", () => {
      if (this.page === page) this.page = this.context.pages().at(-1) ?? null;
    });
  }

  private take(e: FromPage): { picking: boolean } | void {
    if (!e || typeof e !== "object") return;
    if (e.kind === "hello") return { picking: this.picking };
    this.acted = Date.now();
    if (e.kind === "picked") {
      this.emit({ kind: "step", step: e.step });
      void this.pick(false);
    } else this.emit(e);
  }

  async pick(on: boolean): Promise<void> {
    this.picking = on;
    await this.everywhere(`window.__xbpmPick && window.__xbpmPick(${on})`);
  }

  /** Takes over text typed into a field the person has not left yet. */
  async flush(): Promise<void> {
    await this.everywhere("window.__xbpmFlush && window.__xbpmFlush()");
  }

  address(): string {
    return this.page && !this.page.isClosed() ? this.page.url() : this.url;
  }

  private async everywhere(script: string): Promise<void> {
    const frames = this.context.pages().flatMap((p) => p.frames());
    await Promise.all(frames.map((f) => f.evaluate(script).catch(() => {})));
  }
}
