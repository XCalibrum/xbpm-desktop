import { useId } from "react";
import type { Mood } from "./Octopus";
import { useSeason } from "./Season";

/**
 * The penguin of the XBPM "penguins" look (Settings, System, Look), used instead of the neural octopus. The same
 * drawing as in the XBPM portal. `electrify` (the idle penguin on the desktop) makes it hop from time to time.
 */
const BODY = "M 80 8 C 108 8, 119 30, 119 56 C 119 72, 122 80, 130 96 C 138 112, 138 140, 126 156 C 114 171, 46 171, 34 156 C 22 140, 22 112, 30 96 C 38 80, 41 72, 41 56 C 41 30, 52 8, 80 8 Z";
const BELLY = "M 80 44 C 74 32, 52 34, 52 56 C 52 68, 56 76, 52 90 C 44 104, 40 120, 44 138 C 50 160, 110 160, 116 138 C 120 120, 116 104, 108 90 C 104 76, 108 68, 108 56 C 108 34, 86 32, 80 44 Z";
const FLIPPER_L = "M 36 90 C 20 100, 8 122, 10 138 C 11 146, 20 144, 26 136 C 34 126, 40 112, 42 98 Z";
const FLIPPER_R = "M 124 90 C 140 100, 152 122, 150 138 C 149 146, 140 144, 134 136 C 126 126, 120 112, 118 98 Z";

export function Penguin({ mood, className, electrify = false, rgb }: { mood: Mood; className?: string; electrify?: boolean; rgb?: string }) {
  const id = useId().replace(/:/g, "");
  const season = useSeason();
  const scarf = rgb ? `rgb(${rgb})` : "#1e88e5";
  const cheerful = mood === "happy" || mood === "oops";
  return (
    <svg viewBox="0 -30 160 210" aria-hidden className={`neuro peng ${electrify ? "peng-idle" : ""} ${className ?? ""}`} data-mood={mood}>
      <defs>
        <linearGradient id={`${id}-coat`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b4a68" />
          <stop offset="1" stopColor="#141b2b" />
        </linearGradient>
      </defs>
      <g className="peng-body">
        <g fill="#f59f1b" stroke="#b96d00" strokeWidth={1.4} strokeLinejoin="round">
          <path d="M 62 160 C 48 160, 36 168, 40 172 C 46 176, 66 174, 72 168 C 72 162, 68 160, 62 160 Z" />
          <path d="M 98 160 C 112 160, 124 168, 120 172 C 114 176, 94 174, 88 168 C 88 162, 92 160, 98 160 Z" />
        </g>
        <path d={BODY} fill={`url(#${id}-coat)`} stroke="#8fa6c9" strokeOpacity={0.7} strokeWidth={1.6} />
        <path d={BELLY} fill="#ffffff" />
        <path className="peng-flap-l" d={FLIPPER_L} fill={`url(#${id}-coat)`} stroke="#8fa6c9" strokeOpacity={0.7} />
        <path className="peng-flap-r" d={FLIPPER_R} fill={`url(#${id}-coat)`} stroke="#8fa6c9" strokeOpacity={0.7} />
        <g className="peng-eyes">
          {[67, 93].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy={56} r={7.5} fill="#fff" stroke="#c3d2e4" />
              <circle cx={cx} cy={mood === "happy" ? 55 : 56.5} r={4.2} fill="#10131c" />
              <circle cx={cx + 1.4} cy={54.5} r={1.4} fill="#fff" />
            </g>
          ))}
        </g>
        {cheerful ? (
          <g stroke="#b96d00" strokeWidth={1.3} strokeLinejoin="round">
            <path d="M 68 68 Q 80 60, 92 68 L 80 72 Z" fill="#fbb03b" />
            <path d="M 71 73 Q 80 86, 89 73 Q 80 75, 71 73 Z" fill="#e8860c" />
          </g>
        ) : (
          <path d="M 68 69 Q 80 61, 92 69 Q 84 80, 80 81 Q 76 80, 68 69 Z" fill="#fbb03b" stroke="#b96d00" strokeWidth={1.3} strokeLinejoin="round" />
        )}
        <path d="M 49 84 Q 80 98, 111 84 L 114 93 Q 80 110, 46 93 Z M 96 97 L 108 94 L 112 124 L 100 127 Z" fill={scarf} />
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
