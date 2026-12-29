"use client";

import { useState, type FormEvent } from "react";
import { useChat } from "./chat-context";

// Accepts the bare question or the form: ask "question"
function parseCommand(raw: string): string {
  const s = raw.trim();
  const m = s.match(/^ask\s+(.+)$/i);
  const q = m ? m[1].trim() : s;
  return q.replace(/^["'](.*)["']$/, "$1");
}

// Colors the [n] citation markers inside an answer.
function withMarkers(text: string) {
  return text.split(/(\[\d+\])/g).map((part, i) =>
    /^\[\d+\]$/.test(part) ? (
      <span key={i} className="text-accent">
        {part}
      </span>
    ) : (
      part
    )
  );
}

function Prompt() {
  return (
    <>
      <span className="text-accent">docurag@local</span>
      <span className="text-muted-foreground">:~$</span>{" "}
    </>
  );
}

export function TerminalThread() {
  const { messages, loading, send } = useChat();
  const [input, setInput] = useState("");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const q = parseCommand(input);
    if (!q || loading) return;
    void send(q);
    setInput("");
  }

  return (
    <>
      <div className="glass flex flex-1 flex-col gap-1 overflow-y-auto rounded-2xl p-5 font-mono text-sm leading-7">
        {messages.length === 0 && (
          <div className="text-muted-foreground">No questions yet. Try: ask &quot;What does HIPAA cover?&quot;</div>
        )}

        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i}>
              <Prompt />
              ask &quot;{m.content}&quot;
            </div>
          ) : m.role === "error" ? (
            <div key={i} className="text-red-500">
              error: {m.content}
            </div>
          ) : (
            <div key={i} className="mb-3">
              <div className="whitespace-pre-wrap">{withMarkers(m.content)}</div>
              {m.citations.map((c) => (
                <div key={c.index} className="text-muted-foreground">
                  [{c.index}] {c.label}
                </div>
              ))}
            </div>
          )
        )}

        {loading && <div className="text-muted-foreground">searching documents ...</div>}

        <div>
          <Prompt />
          <span
            aria-hidden="true"
            className="inline-block h-4 w-2 animate-pulse bg-accent align-text-bottom motion-reduce:animate-none"
          />
        </div>
      </div>

      <form onSubmit={handleSubmit} className="glass mt-auto flex gap-3 rounded-2xl p-3">
        <label htmlFor="term-q" className="sr-only">
          Ask a question
        </label>
        <input
          id="term-q"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='ask "your question"'
          className="flex-1 bg-transparent px-1 py-2 font-mono text-sm outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-lg bg-accent px-5 py-2 font-mono text-sm font-bold text-white disabled:opacity-50 dark:text-[#0B1220]"
        >
          Run
        </button>
      </form>
    </>
  );
}
