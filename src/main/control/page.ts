/** What the test browser reads from a page. Strings, because they run inside the page and not here. */

/** Names and roles as a person sees them. The recording uses them too, so what was recorded is found again. */
export const NAMING = `  const SELECTOR = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=textbox],[contenteditable=''],[contenteditable=true],[onclick]";
  const clean = (x) => (x || "").replace(/\\s+/g, " ").trim();
  // a label around its field has the options and buttons of the field inside
  const words = (label) => {
    const copy = label.cloneNode(true);
    for (const inner of copy.querySelectorAll("select,input,textarea,button,script,style")) inner.remove();
    return copy.textContent;
  };
  const name = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.textContent || "").join(" ");
    const labels = el.labels ? [...el.labels].map(words).join(" ") : "";
    const own = el.matches("input,select,textarea") ? (/^(submit|button|reset)$/.test(el.type) ? el.value : "") : el.innerText;
    return clean(el.getAttribute("aria-label")) || clean(by) || clean(labels) || clean(own) || clean(el.getAttribute("placeholder")) || clean(el.title) || clean(el.querySelector?.("img[alt]")?.alt) || clean(el.name);
  };
  const role = (el) => el.getAttribute("role") || ({ A: "link", BUTTON: "button", SELECT: "select", TEXTAREA: "text field", SUMMARY: "button", INPUT: { checkbox: "checkbox", radio: "radio", submit: "button", button: "button", reset: "button", file: "file", password: "password field" }[el.type] || "text field" }[el.tagName]) || "element";
  const near = (el) => {
    const box = el.closest("tr,li,fieldset,section,article,dialog,[role=dialog],[role=row],form,nav,header,footer");
    return box ? clean(box.getAttribute("aria-label") || box.querySelector("legend,h1,h2,h3,h4")?.innerText || box.innerText).slice(0, 80) : "";
  };
`;

/**
 * Visible controls with the names a person sees: `{els, info}` with the same order in both. Goes through open shadow
 * roots. A password is never read.
 */
export const COLLECT = `(() => {
${NAMING}  const found = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.matches(SELECTOR)) found.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && !el.closest("[aria-hidden=true],[inert]");
  };
  const state = (el) => {
    const out = [];
    if (el.disabled || el.getAttribute("aria-disabled") === "true") out.push("disabled");
    if (el.checked || el.getAttribute("aria-checked") === "true") out.push("checked");
    if (el.getAttribute("aria-selected") === "true") out.push("selected");
    if (el.getAttribute("aria-expanded") === "true") out.push("expanded");
    if (el.getAttribute("aria-invalid") === "true") out.push("invalid");
    if (el.tagName === "SELECT") out.push("value: " + clean(el.selectedOptions[0]?.label));
    else if (el.matches("input,textarea") && !el.hasAttribute("data-xbpm-secret") && !/^(password|checkbox|radio|submit|button|reset|file)$/.test(el.type) && el.value) out.push("value: " + clean(el.value).slice(0, 80));
    return out.join(", ");
  };
  const els = found.filter(visible).slice(0, 300);
  return { els, info: els.map((el) => ({ role: role(el), name: name(el).slice(0, 120), near: near(el), state: state(el), ...(el.tagName === "SELECT" ? { options: [...el.options].map((o) => clean(o.label)).join(" | ").slice(0, 300) } : {}) })) };
})()`;

export const PAGE_TEXT = `(() => (document.body?.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n\\s*\\n+/g, "\\n").trim().slice(0, 18000))()`;

export interface ElementInfo {
  role: string;
  name: string;
  near: string;
  state: string;
  /** What can be chosen from a list. */
  options?: string;
}

const KIND =
  /^(?:przycisk\p{L}*|pol\p{L}{1,2}|link\p{L}*|zakładk\p{L}*|ikon\p{L}*|list\p{L}{1,2}(?: rozwijan\p{L}*)?|pozycj\p{L}*(?: menu)?|opcj\p{L}*|menu|button|field|link|tab|icon|list|dropdown|checkbox|option|the)\s+/iu;

/** The name inside a description of a place: the quoted part, or the text without the kind of the element. */
export function nameIn(target: string): string {
  const quoted = /[„“"«]([^„”“"»]+)[”“"»]/.exec(target);
  if (quoted) return quoted[1]!.trim();
  return target.replace(KIND, "").trim();
}

/** When a conversation was written to last, shown next to its name: it changes, the name stays. */
const WHEN = /\s+(\d{1,2}:\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}|wczoraj|yesterday|dzisiaj|today|poniedziałek|wtorek|środa|czwartek|piątek|sobota|niedziela|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i;
export const titleOnly = (name: string) => name.replace(WHEN, "").trim();

const plain = (x: string) => x.replace(/\s+/g, " ").replace(/[\s:*]+$/, "").trim().toLocaleLowerCase();

/** Elements with exactly the name from the step. Typing needs a field, clicking takes anything. */
export function sameName(elements: ElementInfo[], target: string, action: string): number[] {
  const wanted = plain(nameIn(target));
  if (!wanted) return [];
  const field = /^(text field|textbox|combobox|select|searchbox|password field)$/;
  const found = elements.flatMap((e, i) => (plain(e.name) === wanted && (action !== "type" || field.test(e.role)) ? [i] : []));
  if (found.length || action === "type") return found;
  // a conversation in a list is recorded by its name, the time beside it is another one every day
  return elements.flatMap((e, i) => (e.role === "row" && plain(titleOnly(e.name)) === wanted ? [i] : []));
}

const KEYS: Record<string, string> = {
  ctrl: "Control", control: "Control", alt: "Alt", shift: "Shift", win: "Meta", cmd: "Meta", esc: "Escape", escape: "Escape", enter: "Enter", tab: "Tab",
  spacja: "Space", space: "Space", delete: "Delete", del: "Delete", backspace: "Backspace", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", "strzałka w górę": "ArrowUp", "strzałka w dół": "ArrowDown", "strzałka w lewo": "ArrowLeft", "strzałka w prawo": "ArrowRight",
};

/** `Ctrl+S` as Playwright writes it. */
export function keyName(raw: string): string {
  return raw
    .split("+")
    .map((part) => part.trim())
    .map((part) => KEYS[part.toLowerCase()] ?? (/^f\d{1,2}$/i.test(part) ? part.toUpperCase() : part.length === 1 ? part.toLowerCase() : part))
    .join("+");
}
