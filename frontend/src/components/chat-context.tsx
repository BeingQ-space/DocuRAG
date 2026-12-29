"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

export type Citation = { index: number; label: string };
export type Passage = { index: number; source: string; page: string; text: string };
export type TraceStep = {
  step: number;
  type: string;
  tool?: string | null;
  query?: string | null;
  k?: number | null;
};

export type AskResult = {
  question: string;
  answer: string;
  mode: string;
  provider: string;
  model: string;
  citations: Citation[];
  passages: Passage[];
  trace: TraceStep[];
  cited: number[];
  latencyMs: number;
};

export type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; citations: Citation[] }
  | { role: "error"; content: string };

type ChatState = {
  messages: Message[];
  loading: boolean;
  lastResult: AskResult | null;
  agentic: boolean;
  setAgentic: (value: boolean) => void;
  topK: number;
  setTopK: (value: number) => void;
  send: (question: string) => Promise<void>;
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const ChatContext = createContext<ChatState | null>(null);

// The [n] markers the model actually used in its answer.
function citedIndices(answer: string): number[] {
  const found = new Set<number>();
  for (const m of answer.matchAll(/\[(\d+)\]/g)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

// FastAPI puts the reason in `detail`; fall back to the status code without it.
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    // body wasn't JSON
  }
  return `Request failed (${res.status}).`;
}

// Holds the conversation so it survives switching between Chat and Terminal,
// and so the right rail can show details of the latest answer.
export function ChatProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastResult, setLastResult] = useState<AskResult | null>(null);
  const [agentic, setAgentic] = useState(false);
  const [topK, setTopK] = useState(5);

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || loading) return;

    setMessages((m) => [...m, { role: "user", content: question }]);
    setLoading(true);
    const started = performance.now();

    try {
      const res = await fetch(`${API_URL}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: topK,
          mode: agentic ? "agentic" : "single_pass",
        }),
      });

      if (!res.ok) {
        const msg = await errorMessage(res);
        setMessages((m) => [...m, { role: "error", content: msg }]);
        return;
      }

      const data = await res.json();
      const cited = citedIndices(data.answer);
      const citations: Citation[] = data.citations ?? [];

      setMessages((m) => [
        ...m,
        {
          role: "assistant",
          content: data.answer,
          citations: citations.filter((c) => cited.includes(c.index)),
        },
      ]);
      setLastResult({
        question,
        answer: data.answer,
        mode: data.mode,
        provider: data.provider ?? "unknown",
        model: data.model ?? "unknown",
        citations,
        passages: data.passages ?? [],
        trace: data.trace ?? [],
        cited,
        latencyMs: Math.round(performance.now() - started),
      });
    } catch {
      setMessages((m) => [
        ...m,
        { role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <ChatContext.Provider
      value={{ messages, loading, lastResult, agentic, setAgentic, topK, setTopK, send }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat(): ChatState {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat must be used inside <ChatProvider>");
  return ctx;
}
