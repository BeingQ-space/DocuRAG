"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useChat } from "./chat-context";
import { Icon } from "./icons";
import { NetworkIndicator } from "./network";
import { StatusBadge } from "./status-badge";
import { ThemeToggle } from "./theme-toggle";

// Tabs with an href are real pages; the rest aren't built yet.
const TABS: { label: string; href?: string }[] = [
  { label: "Chat", href: "/" },
  { label: "Documents", href: "/documents" },
  { label: "Database", href: "/database" },
  { label: "Insights", href: "/insights" },
  { label: "Network", href: "/network" },
  { label: "Settings", href: "/settings" },
];

// On the chat page, clicking Chat again opens a menu to pick the view.
function ChatViewMenu() {
  const { view, setView } = useChat();
  const [open, setOpen] = useState(false);
  const views = [
    { value: "chat", label: "Chat", hint: "Conversation view", icon: "answers" },
    { value: "terminal", label: "Terminal", hint: "Command-line view", icon: "terminal" },
  ] as const;
  return (
    <div className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        aria-current="page"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Choose the chat view"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 rounded-lg bg-accent/15 px-3 py-2 text-sm font-bold text-accent transition-colors duration-200"
      >
        Chat
        <span className={`transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
          <Icon name="chevron" size={14} />
        </span>
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close menu" tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div role="menu" aria-label="Chat view" className="glass-menu menu-solid absolute left-0 z-20 mt-2 w-56 rounded-xl p-1">
            {views.map((v) => (
              <button
                key={v.value}
                type="button"
                role="menuitemradio"
                aria-checked={view === v.value}
                onClick={() => {
                  setView(v.value);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent/10"
              >
                <span className="text-accent">
                  <Icon name={v.icon} />
                </span>
                <span className="flex flex-col">
                  <span className="font-semibold">{v.label}</span>
                  <span className="text-xs text-muted-foreground">{v.hint}</span>
                </span>
                {view === v.value && (
                  <span className="ml-auto text-accent">
                    <Icon name="check" />
                  </span>
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function AppHeader() {
  const pathname = usePathname();

  return (
    <header className="glass relative z-30 flex items-center justify-between px-8 py-4">
      <h1 className="flex items-center gap-2 text-lg font-extrabold">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.6" aria-hidden="true">
          <path d="M4 5h16v11H8l-4 4V5z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        DocuRAG
      </h1>

      <nav aria-label="Primary" className="flex gap-1">
        {TABS.map((t) =>
          t.href === "/" && pathname === "/" ? (
            <ChatViewMenu key={t.label} />
          ) : t.href ? (
            <Link
              key={t.label}
              href={t.href}
              aria-current={pathname === t.href ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm transition-colors duration-200 ${
                pathname === t.href
                  ? "bg-accent/15 font-bold text-accent"
                  : "font-semibold text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground"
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
        <NetworkIndicator />
        <StatusBadge />
      </div>
    </header>
  );
}
