/**
 * Tooltips of our own in place of the ones of the system, which do not follow the look of the app. The text still
 * comes from `title`, moved aside while the pointer is there so the system does not draw its own on top.
 * The mascot windows keep the system ones: they are too small to hold a tooltip.
 */
const DELAY_MS = 450;
const GAP = 8;

export function installTooltips(doc: Document): void {
  let target: Element | null = null;
  let text = "";
  let tip: HTMLDivElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => {
    clearTimeout(timer);
    tip?.remove();
    tip = null;
    if (target && !target.hasAttribute("title")) target.setAttribute("title", text);
    target = null;
  };

  const show = () => {
    if (!target?.isConnected) return hide();
    const box = target.getBoundingClientRect();
    const view = doc.documentElement;
    tip = doc.createElement("div");
    tip.className = "tip";
    // the name of the element already says it to screen readers
    tip.setAttribute("aria-hidden", "true");
    tip.textContent = text;
    doc.body.append(tip);
    const below = box.bottom + GAP + tip.offsetHeight <= view.clientHeight;
    const left = Math.min(box.left + box.width / 2 - tip.offsetWidth / 2, view.clientWidth - tip.offsetWidth - 6);
    tip.style.left = `${Math.max(6, left)}px`;
    tip.style.top = `${below ? box.bottom + GAP : Math.max(6, box.top - GAP - tip.offsetHeight)}px`;
  };

  doc.addEventListener("pointerover", (e) => {
    const from = e.target as Element;
    if (target?.contains(from)) return;
    hide();
    const found = from.closest?.("[title]");
    const title = found?.getAttribute("title");
    if (!found || !title || found.closest(".idle, .bubble")) return;
    target = found;
    text = title;
    found.removeAttribute("title");
    timer = setTimeout(show, DELAY_MS);
  });
  doc.addEventListener("pointerout", (e) => {
    if (target && !target.contains(e.relatedTarget as Node | null)) hide();
  });
  for (const type of ["pointerdown", "keydown", "scroll"]) doc.addEventListener(type, hide, true);
}
