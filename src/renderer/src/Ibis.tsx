import { useId } from "react";
import type { Mood } from "./Octopus";
import { useSeason } from "./Season";

/**
 * The sacred ibis of the XBPM "egypt" look (Settings, System, Look), used instead of the neural octopus. The same
 * drawing as in the XBPM portal; it moves like the penguin (`peng-*` styles).
 */
const NECK = "M 60 66 C 66 84, 62 92, 52 104 L 108 104 C 98 92, 94 84, 100 66 Z";
const HEAD = "M 80 14 C 104 14, 116 34, 116 54 C 116 76, 100 88, 80 88 C 60 88, 44 76, 44 54 C 44 34, 56 14, 80 14 Z";
const BODY = "M 80 88 C 112 88, 132 108, 130 128 C 128 150, 106 160, 80 160 C 54 160, 32 150, 30 128 C 28 108, 48 88, 80 88 Z";
const PLUMES = "M 46 146 C 58 160, 102 160, 114 146 L 124 166 L 108 158 L 104 172 L 92 160 L 80 170 L 68 160 L 56 172 L 52 158 L 36 166 Z";
const BEAK = "M 70 65 C 72 59, 90 59, 92 66 C 94 96, 82 120, 52 134 C 70 114, 72 92, 70 65 Z";
const COLLAR = "M 57 84 Q 80 94, 103 84 L 116 101 Q 80 124, 44 101 Z";
const WINGS = [
  "M 40 100 C 22 108, 8 128, 8 144 C 10 152, 20 148, 28 140 C 38 130, 46 118, 48 106 Z",
  "M 120 100 C 138 108, 152 128, 152 144 C 150 152, 140 148, 132 140 C 122 130, 114 118, 112 106 Z",
];
const TIPS = [
  "M 17 128 C 11 135, 8 140, 8 144 C 10 152, 20 148, 28 140 C 31 137, 33 134, 35 131 Z",
  "M 143 128 C 149 135, 152 140, 152 144 C 150 152, 140 148, 132 140 C 129 137, 127 134, 125 131 Z",
];

export function Ibis({ mood, className, electrify = false, rgb }: { mood: Mood; className?: string; electrify?: boolean; rgb?: string }) {
  const id = useId().replace(/:/g, "");
  const season = useSeason();
  const collar = rgb ? `rgb(${rgb})` : "#1e88e5";
  return (
    <svg viewBox="0 -30 160 210" aria-hidden className={`neuro peng ${electrify ? "peng-idle" : ""} ${className ?? ""}`} data-mood={mood} data-ibis="">
      <g className="peng-body">
        <g fill="none" stroke="#8d7a6c" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M 68 156 L 66 171 M 56 173 L 66 171 L 76 173" />
          <path d="M 92 156 L 94 171 M 84 173 L 94 171 L 104 173" />
        </g>
        <path d={PLUMES} fill="#1c1a22" />
        <path d={BODY} fill="#fffaf0" stroke="#c9b791" strokeWidth={1.4} />
        <path d={NECK} fill="#1c1a22" />
        {WINGS.map((d, i) => (
          <g key={`${id}-${d}`} className={i ? "peng-flap-r" : "peng-flap-l"}>
            <path d={d} fill="#f7f1e3" stroke="#c9b791" strokeWidth={1.3} />
            <path d={TIPS[i]} fill="#1c1a22" />
          </g>
        ))}
        <path d={HEAD} fill="#1c1a22" stroke="#8d7a5c" strokeWidth={1.4} />
        <g className="peng-eyes">
          <path d="M 59 57 L 49 62 M 101 57 L 111 62" stroke="#e0b04a" strokeWidth={2.4} strokeLinecap="round" />
          {[67, 93].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy={56} r={7.5} fill="#fff" stroke="#e0b04a" strokeWidth={1.4} />
              <circle cx={cx} cy={mood === "happy" ? 55 : 56.5} r={4.2} fill="#10131c" />
              <circle cx={cx + 1.4} cy={54.5} r={1.4} fill="#fff" />
            </g>
          ))}
        </g>
        <path d={COLLAR} fill={collar} stroke="#e0b04a" strokeWidth={2} strokeLinejoin="round" />
        <path d={BEAK} fill="#4a4550" stroke="#8d8796" strokeWidth={1.2} strokeLinejoin="round" />
        {(mood === "happy" || mood === "oops") && <path d="M 74 70 C 84 92, 90 110, 82 132 C 82 110, 74 92, 70 72 Z" fill="#4a4550" stroke="#8d8796" />}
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
