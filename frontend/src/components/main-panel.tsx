"use client";

import { useState } from "react";
import { ChatThread } from "./chat-thread";
import { TerminalThread } from "./terminal-thread";

export function MainPanel() {
  const [view, setView] = useState<"chat" | "terminal">("chat");

  const segBase = "rounded-lg px-3.5 py-2 text-sm font-bold";
  const segActive = "bg-accent text-white dark:text-[#0B1220]";
  const segInactive = "font-semibold text-muted-foreground";

  return (
    <main className="flex min-w-0 flex-col gap-5 p-6">
      <div role="group" aria-label="View" className="glass inline-flex w-fit rounded-xl p-0.5">
        <button
          type="button"
          aria-pressed={view === "chat"}
          onClick={() => setView("chat")}
          className={`${segBase} ${view === "chat" ? segActive : segInactive}`}
        >
          Chat
        </button>
        <button
          type="button"
          aria-pressed={view === "terminal"}
          onClick={() => setView("terminal")}
          className={`${segBase} ${view === "terminal" ? segActive : segInactive}`}
        >
          Terminal
        </button>
      </div>

      {view === "chat" ? <ChatThread /> : <TerminalThread />}
    </main>
  );
}
