/** Small line icons (24 x 24, drawn with the text color). Every use sits in a button that carries the text label. */
const PATHS = {
  copy: "M9 9h10v11H9zM5 15V4h10",
  check: "M5 12.5l4.5 4.5L19 7.5",
  paste: "M9 4h6v3H9zM7 5.5H5v15h14v-15h-2M9 12h6M9 16h4",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  back: "M10 6l-6 6 6 6M4 12h16",
  history: "M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4M12 8v4.5l3 2",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 12l2-1-1-3-2 .3-1.3-1.6.3-2-3-1-1 1.8h-2L9.9 2.7l-3 1 .3 2L5.9 7.3 3.9 7l-1 3 2 1v2l-2 1 1 3 2-.3 1.3 1.6-.3 2 3 1 1-1.8h2l1 1.8 3-1-.3-2 1.3-1.6 2 .3 1-3-2-1Z",
  close: "M6 6l12 12M18 6L6 18",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  pin: "M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v6",
  attach: "M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3l7.5-7.5",
  play: "M8 5l11 7-11 7z",
  agents: "M12 3a6 6 0 0 0-6 6v2a6 6 0 0 0 12 0V9a6 6 0 0 0-6-6ZM9.5 10h.01M14.5 10h.01M7 15l-2 5M17 15l2 5M10 16l-.5 4.5M14 16l.5 4.5",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3M7.5 15h9",
  star: "M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 16.9l-5.3 2.7 1-5.8-4.2-4.1 5.9-.9z",
  stop: "M7 7h10v10H7z",
  record: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  plus: "M12 5v14M5 12h14",
  send: "M4 12l16-8-6 16-3-7z",
  remote: "M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM12 7.5h.01M9.5 12h.01M14.5 12h.01M9.5 16h.01M14.5 16h.01",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A square button with an icon. The text shows as a tooltip and is what screen readers read. */
export function IconButton({
  icon,
  label,
  onClick,
  primary,
  disabled,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button type="button" className={primary ? "icon-btn primary" : "icon-btn"} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  );
}
