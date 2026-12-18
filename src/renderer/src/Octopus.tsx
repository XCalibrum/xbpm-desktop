import { useId } from "react";

/**
 * The XBPM octopus (the realistic one from the XBPM sign in screen), redrawn for the desktop. Moods: idle
 * (breathing, arms waving slowly), busy (hopping), happy (a run is done) and oops (a run failed).
 */
export type Mood = "idle" | "busy" | "happy" | "oops";

const mirror = (d: string) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${240 - Number(x)} ${y}`);

const SIDE_ARMS = [
  "M 82 78 C 60 70, 38 56, 22 66 C 10 74, 16 90, 30 84",
  "M 84 90 C 64 98, 44 92, 34 106 C 26 118, 38 128, 48 120",
  "M 90 98 C 80 114, 62 124, 42 128 C 28 131, 20 126, 24 118",
];
const GRIP = "M 98 100 C 92 112, 86 122, 88 132 C 90 142, 100 142, 101 135";
const ARMS = [...SIDE_ARMS, ...SIDE_ARMS.map(mirror)];
const HEAD = "M 120 8 C 162 8, 172 48, 166 74 C 162 92, 148 104, 120 104 C 92 104, 78 92, 74 74 C 68 48, 78 8, 120 8 Z";

/** Mottled skin: x, y, radius, light patch. */
const MOTTLES = [
  [96, 24, 7, false], [118, 18, 5, true], [138, 26, 8, false], [152, 46, 6, true], [90, 44, 6, true], [104, 38, 4, false],
  [128, 40, 5, false], [146, 66, 5, false], [86, 66, 4, false], [116, 30, 3, true], [160, 62, 3, true], [80, 54, 3, false],
] as const;

/** Suckers along an arm made of two cubic Bézier segments, smaller towards the tip. */
export function suckersAlong(d: string) {
  const n = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const at = (i: number) => [n[i * 2] ?? 0, n[i * 2 + 1] ?? 0] as const;
  const count = 9;
  return Array.from({ length: count }, (_, k) => {
    const u = 0.35 + (k / (count - 1)) * 1.6;
    const seg = u < 1 ? 0 : 1;
    const t = u - seg;
    const p = [0, 1, 2, 3].map((j) => at(seg * 3 + j));
    const w = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
    const point = (axis: 0 | 1) => Math.round(p.reduce((sum, q, j) => sum + q[axis] * (w[j] ?? 0), 0) * 10) / 10;
    return { x: point(0), y: point(1), r: Math.round((2.7 - (k / count) * 1.5) * 10) / 10 };
  });
}

export function palette(hue = 14) {
  const h = Math.round(((hue % 360) + 360) % 360);
  return {
    bodyTop: `hsl(${h}, 46%, 52%)`,
    bodyBottom: `hsl(${h}, 42%, 28%)`,
    armTop: `hsl(${h}, 44%, 46%)`,
    armBottom: `hsl(${h}, 40%, 24%)`,
    sucker: `hsl(${h}, 38%, 82%)`,
    spot: `hsl(${h}, 44%, 18%)`,
  };
}

export function Octopus({ mood, hue = 14, className }: { mood: Mood; hue?: number; className?: string }) {
  const c = palette(hue);
  const id = useId().replace(/:/g, "");
  const lid = mood === "happy" ? 6 : mood === "oops" ? -2 : 0;
  const eyeY = mood === "happy" ? -0.6 : 0;
  const limb = (d: string) => (
    <>
      <path d={d} fill="none" stroke={`url(#${id}-arm)`} strokeWidth={11} strokeLinecap="round" />
      <g fill={c.sucker} stroke={c.spot} strokeWidth={0.6}>
        {suckersAlong(d).map((s, k) => (
          <circle key={k} cx={s.x} cy={s.y} r={s.r} />
        ))}
      </g>
    </>
  );
  return (
    <svg viewBox="0 0 240 150" aria-hidden className={`octo ${className ?? ""}`} data-mood={mood}>
      <defs>
        <linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.bodyTop} />
          <stop offset="1" stopColor={c.bodyBottom} />
        </linearGradient>
        <linearGradient id={`${id}-arm`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.armTop} />
          <stop offset="1" stopColor={c.armBottom} />
        </linearGradient>
        <radialGradient id={`${id}-iris`} cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="#f3d27a" />
          <stop offset="0.7" stopColor="#c98a2c" />
          <stop offset="1" stopColor="#6e3f12" />
        </radialGradient>
        <radialGradient id={`${id}-shine`} cx="0.35" cy="0.25" r="0.5">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="octo-bounce">
        {ARMS.map((d, i) => (
          <g
            key={i}
            className="octo-arm"
            style={{ animationDelay: `${(i % 3) * -0.7 - (i >= 3 ? 0.35 : 0)}s`, transformOrigin: i < 3 ? "90px 90px" : "150px 90px" }}
          >
            {limb(d)}
          </g>
        ))}
        <g className="octo-head">
          <path d={HEAD} fill={`url(#${id}-body)`} stroke={c.spot} strokeOpacity={0.35} strokeWidth={1} />
          {MOTTLES.map(([x, y, r, light]) => (
            <ellipse
              key={`${x}-${y}`}
              cx={x}
              cy={y}
              rx={r * 1.25}
              ry={r * 0.8}
              transform={`rotate(${((x * 7) % 60) - 30} ${x} ${y})`}
              fill={light ? "hsl(24, 50%, 70%)" : c.spot}
              opacity={light ? 0.28 : 0.34}
            />
          ))}
          <path d={HEAD} fill={`url(#${id}-shine)`} />
          <g className="octo-eyes">
            {[104, 136].map((cx) => (
              <g key={cx}>
                <ellipse cx={cx} cy={64} rx={13} ry={11.5} fill={c.bodyBottom} opacity={0.55} />
                <ellipse cx={cx} cy={64} rx={11} ry={10} fill={`url(#${id}-iris)`} />
                <g style={{ transform: `translateY(${eyeY}px)` }}>
                  <rect x={cx - 8.5} y={61.4} width={17} height={5.2} rx={2.6} fill="#120a05" />
                  <circle cx={cx + 3} cy={60.5} r={1.8} fill="#fff" opacity={0.85} />
                </g>
                <path
                  d={`M ${cx - 13.5} 64 C ${cx - 11} ${47.5 + lid}, ${cx + 11} ${47.5 + lid}, ${cx + 13.5} 64 L ${cx + 13.5} 50 L ${cx - 13.5} 50 Z`}
                  fill={c.bodyTop}
                />
                <path
                  d={`M ${cx - 12} ${64 - (11 - lid) * 0.6} C ${cx - 8} ${49 + lid}, ${cx + 8} ${49 + lid}, ${cx + 12} ${64 - (11 - lid) * 0.6}`}
                  fill="none"
                  stroke={c.spot}
                  strokeOpacity={0.5}
                  strokeWidth={1.2}
                />
              </g>
            ))}
          </g>
        </g>
        {limb(GRIP)}
        {limb(mirror(GRIP))}
      </g>
    </svg>
  );
}
