import { build, place } from "../src/renderer/src/NeuroOctopus";

/** The neural octopus as a static SVG (input of `scripts/icons.cjs`): `line` and `dot` scale the stroke and the nodes. */
export function neuroSvg(line: number, dot: number, maxLevel = 99, tile = false, pad = 6): string {
  const built = build();
  const nodes = built.nodes;
  const links = built.links.filter((l) => nodes[l.a]!.level <= maxLevel && nodes[l.b]!.level <= maxLevel);
  place(nodes, 2, 0);
  const S = 400;
  const shown = nodes.filter((n) => n.level <= maxLevel);
  const xs = shown.map((n) => n.x * S);
  const ys = shown.map((n) => n.y * S);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const side = Math.max(maxX - minX, maxY - minY) * 1.1;
  const vx = (minX + maxX) / 2 - side / 2;
  const vy = (minY + maxY) / 2 - side / 2;
  const teal = "rgb(54,197,184)";
  const lines = links
    .map((l) => `<line x1="${nodes[l.a]!.x * S}" y1="${nodes[l.a]!.y * S}" x2="${nodes[l.b]!.x * S}" y2="${nodes[l.b]!.y * S}"/>`)
    .join("");
  const dots = shown
    .map((n) => `<circle cx="${n.x * S}" cy="${n.y * S}" r="${(n.r > 5 ? 5 : n.r > 2.5 ? 2.6 : 2) * dot}"/>`)
    .join("");
  const eyes = shown.filter((n) => n.r > 5).map((n) => `<circle cx="${n.x * S + 1}" cy="${n.y * S + 1}" r="${2.2 * dot}" fill="#e8f4fb"/>`).join("");
  const mesh = `<g stroke="${teal}" stroke-width="${line}" stroke-linecap="round" opacity="${tile ? 1 : 0.8}">${lines}</g><g fill="${teal}">${dots}</g>${eyes}`;
  if (!tile) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${side} ${side}">${mesh}</svg>`;
  // on a dark rounded tile the fine mesh stays readable on light title bars and task bars
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d4263"/><stop offset="1" stop-color="#06283d"/></linearGradient></defs><rect width="100" height="100" rx="22" fill="url(#g)"/><svg x="${pad}" y="${pad}" width="${100 - 2 * pad}" height="${100 - 2 * pad}" viewBox="${vx} ${vy} ${side} ${side}">${mesh}</svg></svg>`;
}
