// Line icons for the Fjord shell and pages (24px grid, stroked with currentColor). Decorative: always aria-hidden.
const PATHS = {
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  uptime: "M3 12h4l3-7 4 14 3-7h4",
  docker: "M3 13h18v2a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM6 9h3v4H6zM10 9h3v4h-3zM14 9h3v4h-3zM10 5h3v4h-3z",
  terminal: "M4 5h16v14H4zM8 10l3 2-3 2M13 15h3",
  config: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4",
  budget: "M4 7h16v12H4zM4 7l2-3h12l2 3M15 13h2",
  docs: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  portfolio: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6",
  back: "M15 6l-6 6 6 6",
  forward: "M9 6l6 6-6 6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-3.5-3.5",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  sun: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  auto: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 3v18",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0",
  signout: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4",
  menu: "M4 6h16M4 12h16M4 18h16",
  power: "M12 3v8M7 6a7 7 0 1 0 10 0",
  restart: "M20 12a8 8 0 1 1-3-6.3M20 4v5h-5",
  play: "M8 5l11 7-11 7z",
  logs: "M5 6h14M5 12h14M5 18h9",
  filter: "M4 6h16M7 12h10M10 18h4",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12l5 5 9-10",
  alert: "M12 4l9 16H3zM12 10v4M12 17h.01",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The Fjord mark: a rounded accent square with an M. */
export function Logo({ className = "logo" }: { className?: string }) {
  return (
    <svg className={className} width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="10" fill="var(--accent)" />
      <path
        d="M10 22V10l6 6 6-6v12"
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
