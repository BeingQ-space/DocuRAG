import { ThemeToggle } from "@/components/theme-toggle";
import { MainPanel } from "@/components/main-panel";
import { ActivityPanel } from "@/components/activity-panel";
import { Sidebar } from "@/components/sidebar";
import { StatusBadge } from "@/components/status-badge";

export default function Home() {
  return (
    <div className="relative h-dvh overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-36 -left-24 h-[440px] w-[440px] rounded-full opacity-20 blur-[100px]"
        style={{ background: "var(--glow-a)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-44 -right-28 h-[500px] w-[500px] rounded-full opacity-[0.18] blur-[110px]"
        style={{ background: "var(--glow-b)" }}
      />

      <div className="relative z-10 flex h-full flex-col">
        <header className="glass flex items-center justify-between px-8 py-4">
          <h1 className="flex items-center gap-2 text-lg font-extrabold">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.6" aria-hidden="true">
              <path d="M4 5h16v11H8l-4 4V5z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            DocuRAG
          </h1>

          <nav aria-label="Primary" className="flex gap-1">
            <span className="rounded-lg bg-accent/15 px-3 py-2 text-sm font-bold text-accent">Chat</span>
            <a href="#" className="rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-accent">Documents</a>
            <a href="#" className="rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-accent">Database</a>
            <a href="#" className="rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-accent">Insights</a>
            <a href="#" className="rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-accent">Settings</a>
          </nav>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <StatusBadge />
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-bold text-white dark:text-[#0B1220]">
              BQ
            </div>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[auto_1fr_auto] grid-rows-[minmax(0,1fr)] max-[680px]:grid-cols-1">
          <Sidebar />
          <MainPanel />
          <ActivityPanel />
        </div>
      </div>
    </div>
  );
}
