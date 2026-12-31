import type { Mood } from "./Octopus";
import { useSeason } from "./Season";

/**
 * The camel of the XBPM "egypt" look (Settings, System, Look), used instead of the neural octopus. The same
 * drawing as in the XBPM portal; it moves like the penguin (`peng-*` styles).
 */
const HUMPS = "M 34 128 C 26 88, 46 76, 58 100 L 102 100 C 114 76, 134 88, 126 128 Z";
const BODY = "M 80 92 C 110 92, 128 110, 126 132 C 124 152, 106 160, 80 160 C 54 160, 36 152, 34 132 C 32 110, 50 92, 80 92 Z";
const NECK = "M 58 74 C 62 92, 60 108, 58 122 Q 80 134, 102 122 C 100 108, 98 92, 102 74 Z";
const HEAD = "M 80 20 C 102 20, 112 34, 111 52 C 110 66, 114 70, 112 82 C 110 97, 96 103, 80 103 C 64 103, 50 97, 48 82 C 46 70, 50 66, 49 52 C 48 34, 58 20, 80 20 Z";
const EAR_L = "M 54 36 C 42 34, 35 22, 39 16 C 47 15, 58 22, 62 30 Z";
const EAR_R = "M 106 36 C 118 34, 125 22, 121 16 C 113 15, 102 22, 98 30 Z";
const LEG_L = "M 45 108 C 30 116, 22 132, 22 146 C 24 154, 36 154, 38 147 C 38 136, 46 126, 54 120 Z";
const LEG_R = "M 115 108 C 130 116, 138 132, 138 146 C 136 154, 124 154, 122 147 C 122 136, 114 126, 106 120 Z";
const FUR = "#d9a86a";
const EDGE = "#9b6c38";
const LIGHT = "#f0d3a2";
const DARK = "#6b4522";
const GOLD = "#e0b04a";

export function Camel({ mood, className, electrify = false, rgb }: { mood: Mood; className?: string; electrify?: boolean; rgb?: string }) {
  const season = useSeason();
  const color = rgb ? `rgb(${rgb})` : "#1e88e5";
  return (
    <svg viewBox="0 -30 160 210" aria-hidden className={`neuro peng ${electrify ? "peng-idle" : ""} ${className ?? ""}`} data-mood={mood} data-camel="">
      <g className="peng-body">
        <path d={HUMPS} fill="#c38f52" stroke={EDGE} strokeWidth={1.4} />
        <path d="M 52 146 h 18 v 24 h -18 Z M 90 146 h 18 v 24 h -18 Z" fill={FUR} stroke={EDGE} strokeWidth={1.4} />
        <path d="M 49 168 h 24 q 2 8 -12 8 q -14 0 -12 -8 Z M 87 168 h 24 q 2 8 -12 8 q -14 0 -12 -8 Z" fill={DARK} />
        <path d={BODY} fill={FUR} stroke={EDGE} strokeWidth={1.4} />
        <path d={NECK} fill={FUR} stroke={EDGE} strokeWidth={1.4} />
        {[[LEG_L, 30, "l"] as const, [LEG_R, 130, "r"] as const].map(([d, x, side]) => (
          <g key={side} className={`peng-flap-${side}`}>
            <path d={d} fill={FUR} stroke={EDGE} strokeWidth={1.4} />
            <ellipse cx={x} cy={149} rx={8.5} ry={5} fill={DARK} />
          </g>
        ))}
          <g fill={FUR} stroke={EDGE} strokeWidth={1.4}>
            <path d={EAR_L} />
            <path d={EAR_R} />
          </g>
          <path d={HEAD} fill={FUR} stroke={EDGE} strokeWidth={1.4} />
          {/* czupryna */}
          <path d="M 68 24 C 66 14, 74 12, 76 18 C 78 9, 88 10, 87 18 C 93 14, 97 20, 92 25 C 84 21, 76 21, 68 24 Z" fill={EDGE} />
          <g className="peng-eyes">
          {[67, 93].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy={56} r={7.5} fill="#fff" stroke={EDGE} strokeWidth={1.2} />
              <circle cx={cx} cy={mood === "happy" ? 55 : 56.5} r={4.2} fill="#10131c" />
              <circle cx={cx + 1.4} cy={54.5} r={1.4} fill="#fff" />
            </g>
          ))}
          <path d="M 60 50 l -7 -3 M 63 48 l -4 -6 M 100 50 l 7 -3 M 97 48 l 4 -6" stroke={DARK} strokeWidth={1.8} strokeLinecap="round" />
          </g>
          {/* pysk z chrapami i uśmiechem */}
          <path d="M 80 64 C 100 64, 110 72, 108 84 C 106 96, 94 100, 80 100 C 66 100, 54 96, 52 84 C 50 72, 60 64, 80 64 Z" fill={LIGHT} />
          <path d="M 68 72 q 4 -3 7 1 M 92 72 q -4 -3 -7 1 M 80 79 v 7" fill="none" stroke={DARK} strokeWidth={2.2} strokeLinecap="round" />
          {mood === "happy" || mood === "oops" ? (
            <path d="M 68 87 Q 80 102, 92 87 Q 80 90, 68 87 Z" fill="#7a3b2e" stroke={DARK} strokeWidth={1.6} strokeLinejoin="round" />
          ) : (
            <path d="M 66 88 Q 73 94, 80 87 Q 87 94, 94 88" fill="none" stroke={DARK} strokeWidth={2} strokeLinecap="round" />
          )}
          <path d="M 59 106 Q 80 116, 101 106 L 112 119 Q 80 140, 48 119 Z" fill={color} stroke={GOLD} strokeWidth={2} strokeLinejoin="round" />
          <path d="M 55 113 Q 80 127, 105 113" fill="none" stroke={GOLD} strokeWidth={2} strokeDasharray="1.5 5" strokeLinecap="round" />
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
