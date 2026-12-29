import type { ReactNode } from "react";
import type { ShellIconName } from "../types/ui";
import brandMarkUrl from "../../assets/brand/milfiyu-mark-icon-source.png";

type IconRenderer = () => ReactNode;

function IconFrame({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      focusable="false"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      {children}
    </svg>
  );
}

const icons: Record<ShellIconName, IconRenderer> = {
  dashboard: () => (
    <IconFrame>
      <path d="M4 13a8 8 0 0 1 16 0" />
      <path d="M12 13l4-4" />
      <path d="M6.5 17.5h11" />
      <path d="M7 13h.01" />
      <path d="M17 13h.01" />
    </IconFrame>
  ),
  import: () => (
    <IconFrame>
      <path d="M12 4v10" />
      <path d="M8 10l4 4 4-4" />
      <path d="M5 16v3h14v-3" />
    </IconFrame>
  ),
  segments: () => (
    <IconFrame>
      <rect height="14" rx="2" width="16" x="4" y="5" />
      <path d="M4 10h16" />
      <path d="M4 15h16" />
      <path d="M9 5v14" />
    </IconFrame>
  ),
  speaker: () => (
    <IconFrame>
      <path d="M8 17H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v1" />
      <path d="M7 17l-3 3" />
      <circle cx="16" cy="12" r="2.5" />
      <path d="M11.5 20a5 5 0 0 1 9 0" />
    </IconFrame>
  ),
  listener: () => (
    <IconFrame>
      <path d="M6 7a6 6 0 0 1 11 3.5c0 4.5-5 4.5-5 8.5" />
      <path d="M9 9a3 3 0 0 1 5 2c0 2.5-3 2.5-3 5" />
      <path d="M17 18h3l1 2" />
    </IconFrame>
  ),
  contextScopes: () => (
    <IconFrame>
      <path d="M6 5h11a2 2 0 0 1 2 2v12l-4-2-4 2-4-2-4 2V8a3 3 0 0 1 3-3Z" />
      <path d="M8 9h7" />
      <path d="M8 13h5" />
    </IconFrame>
  ),
  characters: () => (
    <IconFrame>
      <circle cx="9" cy="8" r="3" />
      <path d="M4 20a5 5 0 0 1 10 0" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M15 19a4 4 0 0 1 5-3.5" />
    </IconFrame>
  ),
  relations: () => (
    <IconFrame>
      <circle cx="6" cy="7" r="2.5" />
      <circle cx="18" cy="7" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M8.5 7h7" />
      <path d="M7.5 9.5l3 6" />
      <path d="M16.5 9.5l-3 6" />
    </IconFrame>
  ),
  glossary: () => (
    <IconFrame>
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v16H7.5A2.5 2.5 0 0 0 5 21.5v-16Z" />
      <path d="M5 18.5A2.5 2.5 0 0 1 7.5 16H19" />
      <path d="M9 7h6" />
      <path d="M9 11h4" />
    </IconFrame>
  ),
  review: () => (
    <IconFrame>
      <circle cx="12" cy="12" r="8" />
      <path d="M8.5 12l2.2 2.2 4.8-5" />
      <path d="M7 19h10" />
    </IconFrame>
  ),
  export: () => (
    <IconFrame>
      <path d="M12 14V4" />
      <path d="M8 8l4-4 4 4" />
      <path d="M5 16v3h14v-3" />
    </IconFrame>
  ),
  appSettings: () => (
    <IconFrame>
      <path d="M5 7h9" />
      <circle cx="17" cy="7" r="2" />
      <path d="M19 17H10" />
      <circle cx="7" cy="17" r="2" />
      <path d="M5 12h4" />
      <circle cx="12" cy="12" r="2" />
      <path d="M14 12h5" />
    </IconFrame>
  ),
  settings: () => (
    <IconFrame>
      <rect height="10" rx="2" width="12" x="6" y="6" />
      <path d="M9 16v3" />
      <path d="M15 16v3" />
      <path d="M9 3v3" />
      <path d="M15 3v3" />
      <path d="M10 10h4" />
      <path d="M10 13h4" />
    </IconFrame>
  )
};

export function ShellIcon({ name }: { name: ShellIconName }) {
  const Icon = icons[name];
  return <>{Icon()}</>;
}

export function BrandMarkIcon() {
  return <img alt="" aria-hidden="true" className="brand-mark-image" draggable={false} src={brandMarkUrl} />;
}
