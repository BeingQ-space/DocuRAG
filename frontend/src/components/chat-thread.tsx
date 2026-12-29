"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";

type Citation = { index: number; label: string };
type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; citations: Citation[] }
  | { role: "error"; content: string };

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export function ChatThread() {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "user",
      content: "What are the HIPAA breach notification deadlines for a covered entity?",
    },
    {
      role: "assistant",
      content:
        "A covered entity must notify affected individuals without unreasonable delay, and no later than 60 days after discovering a breach [1]. If the breach affects 500 or more residents of a state, the entity must also notify prominent media outlets in that area [2].",
      citations: [
        { index: 1, label: "HIPAA Basics, p.12" },
        { index: 2, label: "Privacy Rule Summary, p.4" },
      ],
    },
  ]);
  const [input, setInput] = useState("");
  const [agentic, setAgentic] = useState(false);
  const [loading, setLoading] = useState(false);

  async function send() {
    const question = input.trim();
    if (!question || loading) return;

    setMessages((m) => [...m, { role: "user", content: question }]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch(`${API_URL}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: 5,
          mode: agentic ? "agentic" : "single_pass",
        }),
      });

      if (res.status === 409) {
        setMessages((m) => [
          ...m,
          { role: "error", content: "No documents are indexed yet. Add PDFs and ingest before asking." },
        ]);
        return;
      }
      if (!res.ok) {
        setMessages((m) => [...m, { role: "error", content: `Request failed (${res.status}).` }]);
        return;
      }

      const data = await res.json();
      setMessages((m) => [
        ...m,
        { role: "assistant", content: data.answer, citations: data.citations ?? [] },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        { role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void send();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <>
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
            <p>{m.content}</p>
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
          disabled={loading}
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
