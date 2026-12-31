import { useEffect, useRef } from "react";
import type { Mood } from "./Octopus";
import { readSeason, type Season } from "./Season";
import { useEgypt, usePenguins, useWorld } from "./Look";
import { Penguin } from "./Penguin";
import { Camel } from "./Camel";
import { WorldMascot } from "./WorldMascot";

/**
 * The neural octopus of the XBPM portal, for the desktop: a mesh in the shape of an octopus. The electrons run
 * mostly along the arms (from the head to the tips), only now and then across the head. The idle octopus on the
 * desktop also gets electrified from time to time: all arms flash, arcs jump between the tips and sparks fly off.
 */

interface Node {
  x: number;
  y: number;
  bx: number;
  by: number;
  /** -1 for the head. */
  arm: number;
  level: number;
  r: number;
  glow: number;
}

interface Link {
  a: number;
  b: number;
  /** Along an arm (`a` is the end nearer to the head). */
  arm: boolean;
}

interface Pulse {
  link: number;
  /** 0: from `a` to `b`, 1: the other way. */
  from: 0 | 1;
  t: number;
  speed: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

const ARMS = 8;
const LEVELS = 9;
/** How long one electrifying lasts, in seconds. */
const ZAP = 1.9;

export function build() {
  const nodes: Node[] = [];
  const links: Link[] = [];
  const add = (bx: number, by: number, arm: number, level: number, r: number) => nodes.push({ x: bx, y: by, bx, by, arm, level, r, glow: 0 });
  for (const [k, count] of [[1, 16], [0.68, 10], [0.36, 5]] as const) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (k === 0.68 ? 0.2 : 0);
      add(Math.cos(a) * 0.22 * k, -0.2 + Math.sin(a) * 0.28 * k, -1, 0, k === 1 ? 2.6 : 2.2);
    }
  }
  add(0, -0.2, -1, 0, 2.4);
  add(-0.08, -0.15, -1, 0, 5.2);
  add(0.08, -0.15, -1, 0, 5.2);
  const head = nodes.map((_, i) => i);
  for (const i of head) {
    for (const j of head) {
      if (j > i && Math.hypot(nodes[i]!.bx - nodes[j]!.bx, nodes[i]!.by - nodes[j]!.by) < 0.125) links.push({ a: i, b: j, arm: false });
    }
  }
  const rows: number[][] = [];
  for (let t = 0; t < ARMS; t++) {
    const row: number[] = [];
    const spread = t / (ARMS - 1) - 0.5;
    for (let l = 0; l < LEVELS; l++) {
      row.push(nodes.length);
      add(spread * 0.3, 0.07 - Math.abs(spread) * 0.04, t, l + 1, Math.max(1.5, 3 - l * 0.18));
    }
    rows.push(row);
  }
  rows.forEach((row, t) => {
    row.slice(1).forEach((n, i) => links.push({ a: row[i]!, b: n, arm: true }));
    const first = nodes[row[0]!]!;
    let best = 0;
    let dist = Infinity;
    for (const i of head) {
      const d = Math.hypot(nodes[i]!.bx - first.bx, nodes[i]!.by - first.by);
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    links.push({ a: best, b: row[0]!, arm: true });
    const next = rows[t + 1];
    if (next) for (let l = 0; l < 3; l++) links.push({ a: row[l]!, b: next[l]!, arm: false });
  });
  const around: number[][] = nodes.map(() => []);
  links.forEach((l, i) => {
    around[l.a]!.push(i);
    around[l.b]!.push(i);
  });
  const tips = rows.map((r) => r[r.length - 1]!);
  const roots = links.map((l, i) => (l.arm && nodes[l.b]!.level === 1 ? i : -1)).filter((i) => i >= 0);
  return { nodes, links, around, tips, roots };
}

export function place(nodes: Node[], time: number, shake: number) {
  for (const n of nodes) {
    if (n.arm < 0) {
      n.x = n.bx + Math.sin(time * 0.9 + n.bx * 9) * 0.004;
      n.y = n.by + Math.cos(time * 0.8 + n.by * 9) * 0.004;
      continue;
    }
    const spread = n.arm / (ARMS - 1) - 0.5;
    const t = n.level / LEVELS;
    const len = 0.5 + (1 - Math.abs(spread) * 1.6) * 0.1;
    const angle = spread * 2.5;
    const wave = Math.sin(time * 1.3 - t * 5 + n.arm * 0.9) * 0.06 * t;
    const curl = Math.sin(t * 3.2 + n.arm * 1.7) * 0.07 * t * t;
    const twitch = shake ? Math.sin(time * 38 + n.arm * 2.1 + n.level) * 0.012 * shake * t : 0;
    n.x = n.bx + Math.sin(angle) * len * t + wave + curl + twitch;
    n.y = n.by + Math.cos(angle) * len * t * 0.8 + Math.abs(spread) * 0.06 * t * t + Math.cos(time * 1.1 + n.arm) * 0.012 * t;
  }
}

const TEAL = "54,197,184";
const TEXT = "232,244,251";

function rgbOf(mood: Mood): { rgb: string; energy: number } {
  if (mood === "busy") return { rgb: TEAL, energy: 0.25 };
  if (mood === "happy") return { rgb: TEAL, energy: 0.14 };
  if (mood === "oops") return { rgb: "255,110,100", energy: 0.08 };
  return { rgb: TEAL, energy: 0.07 };
}

/** A Santa hat (Christmas) or a chick (Easter) on the mesh, in scene units. */
function drawSeasonal(ctx: CanvasRenderingContext2D, season: Season, X: (u: number) => number, Y: (u: number) => number, s: number, k: number, beside = false) {
  ctx.save();
  if (season === "christmas") {
    ctx.translate(X(-0.02), Y(-0.43));
    ctx.rotate(-0.25);
    const w = 0.13 * s;
    const h = 0.2 * s;
    ctx.fillStyle = "#d32f2f";
    ctx.strokeStyle = "#ffcdd2";
    ctx.lineWidth = Math.max(1.5, 2 * k);
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.quadraticCurveTo(-w * 0.4, -h * 1.2, w * 0.7, -h * 0.8);
    ctx.lineTo(w, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // białe futerko z szarym brzegiem, widoczne także na jasnym tle
    ctx.fillStyle = "#fafafa";
    ctx.strokeStyle = "#b0bec5";
    ctx.lineWidth = Math.max(1, k);
    ctx.fillRect(-w * 1.05, -0.02 * s, w * 2.1, 0.045 * s);
    ctx.strokeRect(-w * 1.05, -0.02 * s, w * 2.1, 0.045 * s);
    ctx.beginPath();
    ctx.arc(w * 0.75, -h * 0.8, Math.max(3, 0.03 * s), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (season === "easter") {
    ctx.translate(X(beside ? 0.1 : 0), Y(-0.45));
    const r = 0.07 * s;
    ctx.fillStyle = "#ffe45e";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f08a24";
    ctx.beginPath();
    ctx.moveTo(r * 0.85, -r * 0.1);
    ctx.lineTo(r * 1.5, r * 0.1);
    ctx.lineTo(r * 0.85, r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#3a2a10";
    ctx.beginPath();
    ctx.arc(r * 0.35, -r * 0.3, Math.max(1.2, r * 0.13), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** The octopus as a canvas. `electrify` makes it flash and throw sparks every now and then (the one on the desktop). */
type Props = { mood: Mood; className?: string; electrify?: boolean; rgb?: string };

/** The mascot of the app: the neural octopus, a penguin in the XBPM "penguins" look, a camel in "egypt" or the character of a world look. */
export function NeuroOctopus(props: Props) {
  const penguins = usePenguins();
  const egypt = useEgypt();
  const world = useWorld();
  if (world) return <WorldMascot world={world} {...props} />;
  if (egypt) return <Camel {...props} />;
  return penguins ? <Penguin {...props} /> : <NeuralCanvas {...props} />;
}

function NeuralCanvas({ mood, className, electrify = false, rgb }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ mood, electrify, rgb });
  live.current = { mood, electrify, rgb };

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx) return;
    const { nodes, links, around, tips, roots } = build();
    const pulses: Pulse[] = [];
    const sparks: Spark[] = [];
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let w = 0;
    let h = 0;
    let frame = 0;
    let last = 0;
    let drawn = -1;
    let zapAt = -1;
    let nextZap = 7 + Math.random() * 8;
    let seenMood: Mood = "idle";
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // resizing wipes the canvas; with reduced motion there is no running loop to paint it again
      if (calm) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(draw);
      }
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(canvas);
    resize();

    /** A pulse leaves the head and runs outwards along one arm. */
    const send = (speed: number) => {
      const root = roots[Math.floor(Math.random() * roots.length)];
      if (root !== undefined) pulses.push({ link: root, from: 0, t: 0, speed });
    };
    /** Where a pulse that reached `node` goes on: mostly further out along the arm, rarely across or into the head. */
    const onward = (node: number, came: number): Pulse | null => {
      const from = nodes[node]!;
      const options = around[node]!.filter((i) => i !== came).map((i) => {
        const l = links[i]!;
        const other = nodes[l.a === node ? l.b : l.a]!;
        const outward = l.arm && other.level > from.level && other.arm >= 0;
        return { i, weight: outward ? 8 : l.arm ? 0.4 : from.arm < 0 ? 1 : 0.7 };
      });
      const total = options.reduce((s, o) => s + o.weight, 0);
      if (!options.length || (from.arm >= 0 && from.level === LEVELS)) return null;
      let pick = Math.random() * total;
      for (const o of options) {
        pick -= o.weight;
        if (pick <= 0) return { link: o.i, from: links[o.i]!.a === node ? 0 : 1, t: 0, speed: 2.6 + Math.random() * 1.4 };
      }
      return null;
    };

    const draw = (ms: number) => {
      if (!calm) frame = requestAnimationFrame(draw);
      // about 30 frames a second is enough for a little mesh and keeps the idle octopus cheap
      if (!calm && (document.hidden || ms - drawn < 30)) return;
      drawn = ms;
      const time = ms / 1000;
      const dt = Math.min(0.05, time - last);
      last = time;
      const cur = live.current;
      const base = rgbOf(cur.mood);
      const accent = cur.rgb ?? base.rgb;
      if (cur.mood !== seenMood) {
        if (cur.mood === "happy" || cur.mood === "oops") for (let i = 0; i < 10; i++) send(4 + Math.random() * 2);
        seenMood = cur.mood;
      }
      if (!calm && cur.electrify) {
        nextZap -= dt;
        if (nextZap <= 0 && zapAt < 0) {
          zapAt = time;
          nextZap = 28 + Math.random() * 32;
        }
      }
      const zap = zapAt >= 0 ? (time - zapAt) / ZAP : -1;
      if (zap >= 1) zapAt = -1;
      const live01 = zap >= 0 && zap < 1 ? Math.sin(Math.min(1, zap) * Math.PI) : 0;
      place(nodes, calm ? 2 : time, live01);

      const s = Math.min(w * 0.7, h * 0.68) * (cur.electrify ? 0.9 : 1);
      const ox = w / 2;
      const oy = h * 0.4;
      const k = Math.max(0.3, Math.min(0.75, s / 220));
      const pulseR = Math.min(6, Math.max(1.8, s * 0.017));
      const px = (n: Node) => ox + n.x * s;
      const py = (n: Node) => oy + n.y * s;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = Math.max(1.4, k * 1.8);
      for (const l of links) {
        const na = nodes[l.a]!;
        const nb = nodes[l.b]!;
        ctx.strokeStyle = `rgba(${accent},${0.5 + Math.min(0.45, (na.glow + nb.glow) * 0.4) + live01 * 0.25})`;
        ctx.beginPath();
        ctx.moveTo(px(na), py(na));
        ctx.lineTo(px(nb), py(nb));
        ctx.stroke();
      }
      if (!calm) {
        const rate = Math.max(base.energy, live01 * 1.2);
        const cap = live01 > 0 ? 44 : 22;
        for (let n = Math.floor(rate); n > 0; n--) if (pulses.length < cap) send(3 + Math.random() * 1.5);
        if (pulses.length < cap && Math.random() < rate % 1) send(3 + Math.random() * 1.5);
        // now and then an electron wanders across the head
        if (Math.random() < 0.015) pulses.push({ link: Math.floor(Math.random() * links.length), from: Math.random() < 0.5 ? 0 : 1, t: 0, speed: 2 });
        ctx.globalCompositeOperation = "lighter";
        for (let i = pulses.length - 1; i >= 0; i--) {
          const p = pulses[i]!;
          p.t += dt * p.speed;
          const l = links[p.link]!;
          const fromIndex = p.from === 0 ? l.a : l.b;
          const toIndex = p.from === 0 ? l.b : l.a;
          const from = nodes[fromIndex]!;
          const to = nodes[toIndex]!;
          if (p.t >= 1) {
            to.glow = 1;
            pulses.splice(i, 1);
            if (to.arm >= 0 && to.level === LEVELS && live01 > 0.2) {
              for (let j = 0; j < 3; j++) {
                const a = Math.random() * Math.PI * 2;
                const v = 40 + Math.random() * 90;
                sparks.push({ x: px(to), y: py(to), vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1 });
              }
            }
            const next = Math.random() < 0.92 ? onward(toIndex, p.link) : null;
            if (next) pulses.push(next);
            continue;
          }
          const x = px(from) + (px(to) - px(from)) * p.t;
          const y = py(from) + (py(to) - py(from)) * p.t;
          const g = ctx.createRadialGradient(x, y, 0, x, y, pulseR * 1.6);
          g.addColorStop(0, `rgba(${accent},0.95)`);
          g.addColorStop(0.4, `rgba(${accent},0.45)`);
          g.addColorStop(1, `rgba(${accent},0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, pulseR * 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
        // arcs jump between the neighbouring arm tips
        if (live01 > 0.15) {
          ctx.strokeStyle = `rgba(${TEXT},${0.35 + live01 * 0.5})`;
          ctx.lineWidth = Math.max(1, k * 1.4);
          for (let t = 0; t < tips.length - 1; t++) {
            if (Math.random() > 0.55) continue;
            const a = nodes[tips[t]!]!;
            const b = nodes[tips[t + 1]!]!;
            ctx.beginPath();
            ctx.moveTo(px(a), py(a));
            for (let step = 1; step < 5; step++) {
              const u = step / 5;
              const jitter = (Math.random() - 0.5) * s * 0.07;
              ctx.lineTo(px(a) + (px(b) - px(a)) * u + jitter, py(a) + (py(b) - py(a)) * u + jitter);
            }
            ctx.lineTo(px(b), py(b));
            ctx.stroke();
          }
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i]!;
          sp.life -= dt * 1.4;
          if (sp.life <= 0) {
            sparks.splice(i, 1);
            continue;
          }
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vy += 60 * dt;
          ctx.fillStyle = `rgba(${TEXT},${sp.life})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, Math.max(1, pulseR * 0.45 * sp.life), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
      }
      for (const n of nodes) {
        n.glow = Math.max(0, n.glow - dt * 1.6);
        const r = n.r * k * (1 + n.glow * 0.8 + (n.arm >= 0 ? live01 * 0.5 : 0));
        ctx.fillStyle = `rgba(${accent},${Math.min(1, 0.85 + n.glow * 0.4 + live01 * 0.3)})`;
        ctx.beginPath();
        ctx.arc(px(n), py(n), r, 0, Math.PI * 2);
        ctx.fill();
        if (n.r > 5) {
          ctx.fillStyle = `rgba(${TEXT},0.92)`;
          ctx.beginPath();
          ctx.arc(px(n) + 1, py(n) + 1, r * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const season = readSeason();
      if (season === "christmas" || season === "easter") drawSeasonal(ctx, season, (u) => ox + u * s, (u) => oy + u * s, s, k);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden className={`neuro ${className ?? ""}`} data-mood={mood} />;
}
