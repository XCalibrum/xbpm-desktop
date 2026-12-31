import type { Mood } from "./Octopus";
import { useSeason } from "./Season";
import { mascotFor, type Shape, type WorldId } from "./mascots";

/**
 * The mascot of the XBPM looks `volcano`, `space`, `dungeon` and `elves` (Settings, System, Look): the first
 * character of the look, the same drawing as in the XBPM portal; it moves like the penguin (`peng-*` styles).
 */
export function WorldMascot({ world, mood, className, electrify = false, rgb }: { world: WorldId; mood: Mood; className?: string; electrify?: boolean; rgb?: string }) {
  const season = useSeason();
  const color = rgb ? `rgb(${rgb})` : "#1e88e5";
  const m = mascotFor(world, color, 0);
  const paint = (value: string) => (value === "AGENT" ? color : value);
  const draw = (shapes: readonly Shape[]) =>
    shapes.map(([d, fill, stroke, width, opacity], i) => (
      <path key={i} d={d} fill={fill ? paint(fill) : "none"} stroke={stroke ? paint(stroke) : undefined} strokeWidth={width || undefined} opacity={opacity} strokeLinecap="round" strokeLinejoin="round" />
    ));
  return (
    <svg viewBox="0 -30 160 210" aria-hidden className={`neuro peng ${electrify ? "peng-idle" : ""} ${className ?? ""}`} data-mood={mood} data-world={world}>
      <g className="peng-body">
        {draw(m.back)}
        {draw(m.body)}
        <g className="peng-flap-l">{draw(m.armL)}</g>
        <g className="peng-flap-r">{draw(m.armR)}</g>
        {draw(m.head)}
        <g className="peng-eyes">
          {[67, 93].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy={56} r={7.5} fill="#fff" stroke={m.eyeRim} strokeWidth={1.2} />
              <circle cx={cx} cy={mood === "happy" ? 55 : 56.5} r={4.2} fill="#10131c" />
              <circle cx={cx + 1.4} cy={54.5} r={1.4} fill="#fff" />
            </g>
          ))}
        </g>
        {draw(m.brows)}
        {/* the dwarf's beard lies on the face, so the mouth goes over it */}
        {world === "dungeon" && draw(m.front)}
        {draw(mood === "happy" || mood === "oops" ? m.mouthOpen : m.mouth)}
        {world !== "dungeon" && draw(m.front)}
        {season === "christmas" && (
          <g transform="rotate(-14 72 10)" data-season-accessory="christmas">
            <path d="M 50 16 Q 56 -18, 90 -8 Q 98 -4, 100 10 Q 80 4, 50 16 Z" fill="#d32f2f" stroke="#9a1f1f" strokeWidth={1.2} />
            <path d="M 48 14 Q 76 6, 102 12 L 102 22 Q 76 15, 48 24 Z" fill="#fafafa" stroke="#cfd8dc" />
            <circle cx={96} cy={-4} r={6} fill="#fafafa" stroke="#cfd8dc" />
          </g>
        )}
        {season === "easter" && (
          <g transform="translate(62 -10)" data-season-accessory="easter">
            <ellipse cx={18} cy={14} rx={16} ry={14} fill="#ffe45e" stroke="#e0b800" strokeWidth={1.2} />
            <path d="M 31 12 L 40 15 L 31 18 Z" fill="#f08a24" />
            <circle cx={24} cy={10} r={2} fill="#3a2a10" />
          </g>
        )}
      </g>
    </svg>
  );
}
