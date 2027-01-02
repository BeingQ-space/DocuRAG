// Small stroke icons for section headers and toolbars (24x24 grid, currentColor).
import type { ReactNode } from "react";

const PATHS: Record<string, ReactNode> = {
  palette: <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.7-1.4-.7-2.2 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01" />,
  answers: <path d="M5 5h14v10H9l-4 4V5zM9 9h6M9 12h4" />,
  shield: <path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3z" />,
  folder: <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11z" />,
  drive: <path d="M4 14h16M4 14l2.5-8h11L20 14v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4zM16.5 16.5h.01" />,
  keyboard: <path d="M3 7h18v10H3V7zM7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8" />,
  chats: <path d="M4 5h11v8H8l-4 3V5zM9 16v1h7l4 3v-9h-3" />,
  info: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01" />,
  clock: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2" />,
  upload: <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />,
  library: <path d="M5 4h4v16H5V4zM11 4h4v16h-4V4zM16.5 5.5l3.5 1-3.5 13.5-3.5-1" />,
  cpu: <path d="M8 8h8v8H8V8zM10 2v3M14 2v3M10 19v3M14 19v3M2 10h3M2 14h3M19 10h3M19 14h3M5 5h14v14H5V5z" />,
  chip: <path d="M4 7h16v10H4V7zM8 11h3M8 14h5" />,
  database: <path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />,
  chart: <path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6" />,
  pie: <path d="M12 3v9h9a9 9 0 1 1-9-9zM15 3.5A9 9 0 0 1 20.5 9H15V3.5z" />,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  filter: <path d="M4 5h16l-6 7v6l-4 2v-8L4 5z" />,
  sort: <path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  sun: <path d="M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  monitor: <path d="M3 4h18v12H3V4zM8 20h8M12 16v4" />,
  terminal: <path d="M4 4h16v16H4V4zM8 9l3 3-3 3M13 15h3" />,
  file: <path d="M6 3h8l4 4v14H6V3zM14 3v4h4" />,
  check: <path d="M5 12l5 5 9-10" />,
  share: <path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />,
  globe: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.6 9h16.8M3.6 15h16.8M12 3c2.4 2.4 3.6 5.4 3.6 9s-1.2 6.6-3.6 9M12 3c-2.4 2.4-3.6 5.4-3.6 9s1.2 6.6 3.6 9" />,
  "globe-off": <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.6 9h16.8M3.6 15h16.8M12 3c2.4 2.4 3.6 5.4 3.6 9s-1.2 6.6-3.6 9M12 3c-2.4 2.4-3.6 5.4-3.6 9s1.2 6.6 3.6 9M3 3l18 18" />,
  "arrow-out": <path d="M7 17L17 7M9 7h8v8" />,
  "arrow-in": <path d="M17 7L7 17M15 17H7V9" />,
  blocked: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8" />,
  switch: <path d="M7 17h10a5 5 0 0 0 0-10H7a5 5 0 0 0 0 10zM7 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />,
  download: <path d="M12 4v11M8 11l4 4 4-4M5 19h14" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  split: <path d="M5 4h14v16H5V4zM5 12h14" />,
  lock: <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6v-9z" />,
  eye: <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />,
  "eye-off": <path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />,
  copy: <path d="M9 9h10v11H9V9zM5 15H4V4h11v1" />,
  paste: <path d="M9 4h6v3H9V4zM7 5H5v15h14V5h-2M9 12h6M9 16h4" />,
  key: <path d="M15 7a4 4 0 1 1-3.5 6L5 19.5V21h3v-2h2v-2h2l1.5-1.5A4 4 0 0 1 15 7zM16 9h.01" />,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z" />,
  pencil: <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />,
  speaker: <path d="M4 9v6h4l5 4V5L8 9H4zM16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10" />,
  stop: <path d="M7 7h10v10H7z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  "shield-check": <path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3zM9 12l2 2 4-4" />,
};

export function Icon({ name, size = 16 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name] ?? null}
    </svg>
  );
}
