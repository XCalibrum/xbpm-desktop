import { useEffect, useMemo, useRef } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { bridge, type T } from "./bridge";

/**
 * Task content (Markdown from XBPM) as a formatted page: headings, lists, tables, links, images, quotes, code.
 * The text is untrusted (an agent wrote it), so the HTML is cleaned before it is shown: no scripts, forms, frames,
 * styles or event handlers, and no image is loaded by the page itself. Pictures are fetched by the main process
 * (`asset`) and come back as data addresses, links open in the browser through the main process.
 */

const purify = DOMPurify(window);

purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "IMG") {
    // the page never loads an address by itself: the picture is fetched and checked by the main process
    const src = node.getAttribute("src");
    node.removeAttribute("src");
    node.removeAttribute("srcset");
    if (src) node.setAttribute("data-src", src);
    node.setAttribute("loading", "lazy");
  }
  if (node.tagName === "A") {
    node.removeAttribute("target");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

const CLEAN = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "option", "iframe", "frame", "object", "embed", "svg", "math", "link", "meta", "base", "audio", "video", "source", "script"],
  FORBID_ATTR: ["style", "class", "id", "name", "srcset"],
};

/** Sanitized HTML of a Markdown text. Pictures carry their address in `data-src`. */
export function renderMarkdown(markdown: string): string {
  const html = marked.parse(markdown, { gfm: true, breaks: true, async: false }) as string;
  return purify.sanitize(html, CLEAN) as unknown as string;
}

export function Rich({ markdown, t }: { markdown: string; t: T }) {
  const html = useMemo(() => renderMarkdown(markdown), [markdown]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    let alive = true;
    root.querySelectorAll<HTMLImageElement>("img[data-src]").forEach((img) => {
      const src = img.getAttribute("data-src") ?? "";
      img.classList.add("pending");
      void bridge()
        .asset(src)
        .then((r) => {
          if (!alive) return;
          img.classList.remove("pending");
          if (r.ok) img.src = r.src;
          else {
            const note = document.createElement("span");
            note.className = "muted missing";
            note.textContent = `[${img.alt || t("tasks.image")}]`;
            img.replaceWith(note);
          }
        });
    });
    return () => {
      alive = false;
    };
  }, [html, t]);

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href) void bridge().openLink(href);
  };

  // the HTML was cleaned by DOMPurify above
  return <div ref={box} className="rich" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
