"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useChat } from "./chat-context";
import { Markdown } from "./markdown";

export function ChatThread() {
  const { messages, loading, busy, agentic, setAgentic, renderMarkdown, send } = useChat();
  const [input, setInput] = useState("");

  function submit() {
    if (!input.trim() || busy) return;
    void send(input);
    setInput("");
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <>
      {messages.length === 0 && !loading && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
          <p className="text-base font-semibold text-foreground">Ask anything about your documents</p>
          <p>Every answer cites the exact passages it came from.</p>
        </div>
      )}

      {messages.map((m, i) =>
        m.role === "user" ? (
          <div
            key={i}
            className="max-w-[65%] self-end rounded-[1.75rem] border border-accent/30 bg-accent/15 px-4 py-3.5 text-sm"
          >
            {m.content}
          </div>
        ) : m.role === "error" ? (
          <div key={i} className="max-w-[72%] self-start px-1 text-sm text-red-500">
            {m.content}
          </div>
        ) : (
          <div key={i} className="max-w-[72%] self-start px-1 text-sm leading-relaxed">
            {renderMarkdown ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap">{m.content}</p>}
            {m.citations.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {m.citations.map((c) => (
                  <span
                    key={c.index}
                    className="rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent"
                  >
                    [{c.index}] {c.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      )}
      {loading && (
        <div className="max-w-[72%] self-start px-1 text-sm text-muted-foreground">Thinking...</div>
      )}

      <form onSubmit={handleSubmit} className="glass mt-auto flex items-center gap-2 rounded-2xl p-2.5">
        <button
          type="button"
          aria-label="Upload a document"
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 5v14M5 12h14" strokeLinecap="round" />
          </svg>
        </button>
        <label htmlFor="q" className="sr-only">
          Ask a question
        </label>
        <textarea
          id="q"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything about your documents..."
          className="max-h-28 min-h-[2.25rem] flex-1 resize-none bg-transparent px-1 py-2 text-sm outline-none"
        />
        <label className="flex flex-shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={agentic} onChange={(e) => setAgentic(e.target.checked)} />
          Agentic
        </label>
        <button
          type="submit"
          disabled={busy}
          aria-label="Send"
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-accent text-white disabled:opacity-50 dark:text-[#0B1220]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3 11l18-7-7 18-2-7-9-4z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
    </>
  );
}
