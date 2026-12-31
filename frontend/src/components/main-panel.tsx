"use client";

import { useChat } from "./chat-context";
import { ChatExport } from "./chat-export";
import { ChatThread } from "./chat-thread";
import { TerminalThread } from "./terminal-thread";

export function MainPanel() {
  const { view, freeform, setFreeform } = useChat();

  const segBase = "rounded-lg px-3.5 py-2 text-sm font-bold transition-colors duration-200";
  const segActive = "bg-accent text-on-accent";
  const segInactive = "font-semibold text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground";

  return (
    <main className="flex min-h-0 min-w-0 flex-col gap-5 overflow-hidden p-6">
      <div className="flex items-center justify-between gap-3">
      {/* Where answers come from, per chat: your files (cited) or the model's own knowledge. */}
      <div role="group" aria-label="Answer source" className="glass mr-auto inline-flex w-fit rounded-xl p-0.5">
        <button
          type="button"
          aria-pressed={!freeform}
          title="Answers come only from your files, with citations"
          onClick={() => setFreeform(false)}
          className={`${segBase} ${!freeform ? segActive : segInactive}`}
        >
          Sourced
        </button>
        <button
          type="button"
          aria-pressed={freeform}
          title="Answers come from the model's own knowledge, not your files"
          onClick={() => setFreeform(true)}
          className={`${segBase} ${freeform ? segActive : segInactive}`}
        >
          Freeform
        </button>
      </div>
      <ChatExport />
      </div>

      {view === "chat" ? <ChatThread /> : <TerminalThread />}
    </main>
  );
}
