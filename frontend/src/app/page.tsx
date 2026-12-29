import { ThemeToggle } from "@/components/theme-toggle";
import { MainPanel } from "@/components/main-panel";
import { ActivityPanel } from "@/components/activity-panel";
import { ChatProvider } from "@/components/chat-context";

export default function Home() {
  return (
    <div className="relative min-h-screen overflow-hidden">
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

      <div className="relative z-10 flex min-h-screen flex-col">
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
            <span className="rounded-lg bg-accent/15 px-3 py-1.5 text-xs font-bold text-accent">GPT-4o, online</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-bold text-white dark:text-[#0B1220]">
              BQ
            </div>
          </div>
        </header>

        <ChatProvider>
          <div className="grid flex-1 grid-cols-[260px_1fr_300px] max-[680px]:grid-cols-1">
            <aside aria-label="Chats" className="flex flex-col gap-5 p-5 max-[680px]:hidden">
              <div className="flex items-center justify-between">
                <button type="button" className="flex items-center gap-2 rounded-lg border border-accent/20 bg-accent/10 px-3.5 py-2.5 text-sm font-bold text-accent">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                  </svg>
                  New chat
                </button>
                <button type="button" aria-label="Collapse sidebar" className="glass flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>

              <ul className="flex flex-col gap-1.5 text-sm">
                <li className="rounded-lg bg-accent/10 px-3 py-2.5 font-semibold">HIPAA breach notification</li>
                <li className="rounded-lg px-3 py-2.5 text-muted-foreground">IRS Pub 559 summary</li>
                <li className="rounded-lg px-3 py-2.5 text-muted-foreground">Physical activity guidelines Q&amp;A</li>
                <li className="rounded-lg px-3 py-2.5 text-muted-foreground">Privacy rule overview</li>
              </ul>

              <div className="mt-auto">
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Model</h2>
                <select className="glass w-full rounded-lg px-3 py-2 text-sm">
                  <option>GPT-4o</option>
                  <option>Claude Sonnet 5</option>
                  <option>Llama 3.2, local</option>
                </select>
              </div>
            </aside>

            <MainPanel />
            <ActivityPanel />
          </div>
        </ChatProvider>
      </div>
    </div>
  );
}
