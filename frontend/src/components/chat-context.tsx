"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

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

export type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  lastResult: AskResult | null;
};

export type ProviderInfo = {
  provider: string;
  available: boolean;
  models: string[];
  note: string | null;
};

export type Selection = { provider: string; model: string };

type ChatState = {
  conversations: Conversation[];
  activeId: string;
  messages: Message[];
  lastResult: AskResult | null;
  loading: boolean; // the active chat is waiting for an answer
  busy: boolean; // any chat is waiting (one request at a time)
  newChat: () => void;
  selectChat: (id: string) => void;
  providers: ProviderInfo[] | null;
  modelsError: boolean;
  selection: Selection | null;
  setSelection: (value: Selection) => void;
  agentic: boolean;
  setAgentic: (value: boolean) => void;
  topK: number;
  setTopK: (value: number) => void;
  renderMarkdown: boolean;
  setRenderMarkdown: (value: boolean) => void;
  send: (question: string) => Promise<void>;
};

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const ChatContext = createContext<ChatState | null>(null);

const emptyChat = (id: string): Conversation => ({
  id,
  title: "New chat",
  messages: [],
  lastResult: null,
});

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

// Prefer the server's default model; if that provider can't answer, take the first one that can.
function pickDefault(providers: ProviderInfo[], fallback: Selection): Selection {
  const def = providers.find((p) => p.provider === fallback.provider);
  if (def?.available) return fallback;
  const first = providers.find((p) => p.available && p.models.length > 0);
  return first ? { provider: first.provider, model: first.models[0] } : fallback;
}

// Holds every chat (in memory, until reload), the model choice, and answer
// settings, shared by the sidebar, both chat views, and the right rail.
export function ChatProvider({ children }: { children: ReactNode }) {
  const [conversations, setConversations] = useState<Conversation[]>([emptyChat("chat-1")]);
  const [activeId, setActiveId] = useState("chat-1");
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [modelsError, setModelsError] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [agentic, setAgentic] = useState(false);
  const [topK, setTopK] = useState(5);
  const [renderMarkdown, setRenderMarkdown] = useState(true);
  const nextId = useRef(2);

  useEffect(() => {
    let cancelled = false;
    async function loadModels() {
      try {
        const res = await fetch(`${API_URL}/models`);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (cancelled) return;
        setProviders(data.providers);
        setSelection((current) => current ?? pickDefault(data.providers, data.default));
      } catch {
        if (!cancelled) setModelsError(true);
      }
    }
    void loadModels();
    return () => {
      cancelled = true;
    };
  }, []);

  const active = conversations.find((c) => c.id === activeId) ?? conversations[0];

  function update(id: string, change: (c: Conversation) => Conversation) {
    setConversations((cs) => cs.map((c) => (c.id === id ? change(c) : c)));
  }

  function newChat() {
    if (active.messages.length === 0) return; // already on an empty chat
    const id = `chat-${nextId.current++}`;
    setConversations((cs) => [emptyChat(id), ...cs]);
    setActiveId(id);
  }

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || loadingId) return;
    const chatId = active.id; // answers land in the chat they were asked in

    update(chatId, (c) => ({
      ...c,
      title: c.messages.length === 0 ? question.slice(0, 40) : c.title,
      messages: [...c.messages, { role: "user", content: question }],
    }));
    setLoadingId(chatId);
    const started = performance.now();

    try {
      const res = await fetch(`${API_URL}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: topK,
          mode: agentic ? "agentic" : "single_pass",
          ...(selection ?? {}),
        }),
      });

      if (!res.ok) {
        const msg = await errorMessage(res);
        update(chatId, (c) => ({ ...c, messages: [...c.messages, { role: "error", content: msg }] }));
        return;
      }

      const data = await res.json();
      const cited = citedIndices(data.answer);
      const citations: Citation[] = data.citations ?? [];

      update(chatId, (c) => ({
        ...c,
        messages: [
          ...c.messages,
          {
            role: "assistant",
            content: data.answer,
            citations: citations.filter((x) => cited.includes(x.index)),
          },
        ],
        lastResult: {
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
        },
      }));
    } catch {
      update(chatId, (c) => ({
        ...c,
        messages: [
          ...c.messages,
          { role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` },
        ],
      }));
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <ChatContext.Provider
      value={{
        conversations,
        activeId: active.id,
        messages: active.messages,
        lastResult: active.lastResult,
        loading: loadingId === active.id,
        busy: loadingId !== null,
        newChat,
        selectChat: setActiveId,
        providers,
        modelsError,
        selection,
        setSelection,
        agentic,
        setAgentic,
        topK,
        setTopK,
        renderMarkdown,
        setRenderMarkdown,
        send,
      }}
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
