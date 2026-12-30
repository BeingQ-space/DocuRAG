"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { StatusBadge } from "./status-badge";
import { ThemeToggle } from "./theme-toggle";

// Tabs with an href are real pages; the rest aren't built yet.
const TABS: { label: string; href?: string }[] = [
  { label: "Chat", href: "/" },
  { label: "Documents", href: "/documents" },
  { label: "Database", href: "/database" },
  { label: "Insights", href: "/insights" },
  { label: "Settings" },
];

export function AppHeader() {
  const pathname = usePathname();

  return (
    <header className="glass flex items-center justify-between px-8 py-4">
      <h1 className="flex items-center gap-2 text-lg font-extrabold">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.6" aria-hidden="true">
          <path d="M4 5h16v11H8l-4 4V5z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        DocuRAG
      </h1>

      <nav aria-label="Primary" className="flex gap-1">
        {TABS.map((t) =>
          t.href ? (
            <Link
              key={t.label}
              href={t.href}
              aria-current={pathname === t.href ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm transition-colors duration-200 ${
                pathname === t.href
                  ? "bg-accent/15 font-bold text-accent"
                  : "font-semibold text-muted-foreground hover:text-accent"
              }`}
            >
              {t.label}
            </Link>
          ) : (
            <span
              key={t.label}
              aria-disabled="true"
              title="Not built yet"
              className="cursor-not-allowed rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground/50"
            >
              {t.label}
            </span>
          )
        )}
      </nav>

      <div className="flex items-center gap-3">
        <ThemeToggle />
        <StatusBadge />
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-bold text-white dark:text-[#0B1220]">
          BQ
        </div>
      </div>
    </header>
  );
}
