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

// What we know about the model call behind one answer. `model` is what was
// requested; `reportedModel`, tokens, and load time come from the provider's
// own response (null when the provider doesn't report them).
export type AnswerMeta = {
  provider: string;
  model: string;
  reportedModel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  loadSeconds: number | null;
  latencyMs: number;
};

export type AskResult = {
  question: string;
  answer: string;
  mode: string;
  meta: AnswerMeta;
  citations: Citation[];
  passages: Passage[];
  trace: TraceStep[];
  cited: number[];
  searchQuery: string | null; // single-pass follow-ups: what retrieval actually searched for
  historyTurns: number; // earlier turns sent as memory
};

export type HistoryTurn = { question: string; answer: string };

// One search match, pointing at a question or answer in any chat and version.
export type SearchHit = {
  chatId: string;
  chatTitle: string;
  versionId: string;
  role: "question" | "answer";
  snippet: string;
  matchAt: number;
  matchLength: number;
};

export type Focus = { versionId: string; role: "question" | "answer"; nonce: number };

export type Reply =
  | {
      role: "assistant";
      content: string;
      citations: Citation[];
      meta: AnswerMeta;
      unknownCitations: number[]; // [n] markers in the answer that match no retrieved passage
    }
  | { role: "error"; content: string };

// One version of a question. Editing a question adds a version; each version
// keeps its own answer and its own follow-up turns, so switching versions
// switches the whole conversation below it.
export type Version = {
  id: string;
  question: string;
  memory: boolean; // whether conversation memory was on when it was sent
  reply: Reply | null;
  result: AskResult | null;
  next: Turn | null;
};

// One question slot, holding every version of that question.
export type Turn = { id: string; versions: Version[]; active: number };

export type Conversation = { id: string; title: string; root: Turn | null };

// The flat list the views render: the versions currently shown, top to bottom.
export type Message =
  | {
      role: "user";
      content: string;
      turnId: string;
      versionId: string;
      version: number;
      versions: number;
      memory: boolean;
    }
  | ({ versionId: string } & Reply);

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
  activeTitle: string;
  messages: Message[];
  lastResult: AskResult | null;
  loading: boolean; // the shown path is waiting for an answer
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
  memory: boolean;
  setMemory: (value: boolean) => void;
  focus: Focus | null; // a message to scroll to and highlight (from search)
  reveal: (chatId: string, versionId: string, role: "question" | "answer") => void;
  send: (question: string) => Promise<void>;
  editQuestion: (turnId: string, text: string) => Promise<void>;
  switchVersion: (turnId: string, delta: number) => void;
};

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const ChatContext = createContext<ChatState | null>(null);

export const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Anthropic",
  ollama: "Ollama (local)",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  groq: "Groq",
};

// ---------- conversation tree helpers (pure) ----------

// The versions currently shown, from the first question down. If the backend
// ever gets conversation memory, this path (and only this path) is the history
// to send, so other versions never leak into the context.
export function activePath(root: Turn | null): { turn: Turn; version: Version }[] {
  const path: { turn: Turn; version: Version }[] = [];
  let turn = root;
  while (turn) {
    const version = turn.versions[turn.active];
    path.push({ turn, version });
    turn = version.next;
  }
  return path;
}

export function pathMessages(root: Turn | null): Message[] {
  const out: Message[] = [];
  for (const { turn, version } of activePath(root)) {
    out.push({
      role: "user",
      content: version.question,
      turnId: turn.id,
      versionId: version.id,
      version: turn.active + 1,
      versions: turn.versions.length,
      memory: version.memory,
    });
    if (version.reply) out.push({ ...version.reply, versionId: version.id });
  }
  return out;
}

// The newest answer on the shown path (drives the right rail).
export function latestResult(root: Turn | null): AskResult | null {
  let result: AskResult | null = null;
  for (const { version } of activePath(root)) if (version.result) result = version.result;
  return result;
}

// Applies `change` to the turn with this id, wherever it sits in the tree.
export function updateTurn(turn: Turn | null, id: string, change: (t: Turn) => Turn): Turn | null {
  if (!turn) return null;
  if (turn.id === id) return change(turn);
  return {
    ...turn,
    versions: turn.versions.map((v) => (v.next ? { ...v, next: updateTurn(v.next, id, change) } : v)),
  };
}

// Applies `change` to the version with this id, wherever it sits in the tree.
export function updateVersion(turn: Turn | null, id: string, change: (v: Version) => Version): Turn | null {
  if (!turn) return null;
  return {
    ...turn,
    versions: turn.versions.map((v) => {
      const updated = v.id === id ? change(v) : v;
      return updated.next ? { ...updated, next: updateVersion(updated.next, id, change) } : updated;
    }),
  };
}

// Adds a turn after the last version currently shown.
export function appendTurn(turn: Turn | null, added: Turn): Turn {
  if (!turn) return added;
  return {
    ...turn,
    versions: turn.versions.map((v, i) => (i === turn.active ? { ...v, next: appendTurn(v.next, added) } : v)),
  };
}

// Earlier question/answer pairs on the shown path, before `stopTurnId` (or all
// of them), skipping unanswered or failed turns. This is the memory sent with
// a question, so only the shown branch ever reaches the model.
export function historyBefore(root: Turn | null, stopTurnId: string | null, limit = 6): HistoryTurn[] {
  const out: HistoryTurn[] = [];
  for (const { turn, version } of activePath(root)) {
    if (turn.id === stopTurnId) break;
    if (version.reply?.role === "assistant") out.push({ question: version.question, answer: version.reply.content });
  }
  return out.slice(-limit);
}

// Makes the branch containing `versionId` the shown one (sets each turn on the way).
export function activateVersion(turn: Turn | null, versionId: string): Turn | null {
  if (!turn) return null;
  for (let i = 0; i < turn.versions.length; i++) {
    const v = turn.versions[i];
    if (v.id === versionId) return { ...turn, active: i };
    const below = activateVersion(v.next, versionId);
    if (below !== v.next) {
      return { ...turn, active: i, versions: turn.versions.map((x, j) => (j === i ? { ...x, next: below } : x)) };
    }
  }
  return turn;
}

function snippetAround(text: string, at: number, length: number, radius = 40) {
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + length + radius);
  const prefix = start > 0 ? "…" : "";
  const snippet = prefix + text.slice(start, end).replace(/\s+/g, " ") + (end < text.length ? "…" : "");
  const before = prefix + text.slice(start, at).replace(/\s+/g, " ");
  return { snippet, matchAt: before.length };
}

// Case-insensitive search through every question and answer, in every chat and
// every version (not just the shown branch).
export function searchConversations(conversations: Conversation[], query: string, limit = 30): SearchHit[] {
  const needle = query.trim().toLowerCase();
  const hits: SearchHit[] = [];
  if (needle.length < 2) return hits;

  function check(chat: Conversation, v: Version, role: "question" | "answer", text: string) {
    if (hits.length >= limit) return;
    const at = text.toLowerCase().indexOf(needle);
    if (at < 0) return;
    const { snippet, matchAt } = snippetAround(text, at, needle.length);
    hits.push({ chatId: chat.id, chatTitle: chat.title, versionId: v.id, role, snippet, matchAt, matchLength: needle.length });
  }
  function walk(chat: Conversation, turn: Turn | null) {
    if (!turn) return;
    for (const v of turn.versions) {
      check(chat, v, "question", v.question);
      if (v.reply?.role === "assistant") check(chat, v, "answer", v.reply.content);
      walk(chat, v.next);
    }
  }
  for (const chat of conversations) walk(chat, chat.root);
  return hits;
}

// ---------- display helpers ----------

// The provider-reported model name when there is one, else the requested one.
export function modelLabel(meta: AnswerMeta): string {
  return meta.reportedModel ?? meta.model;
}

// Where the answering model changed from the previous answer: maps the position
// to show a "switched" marker (before the question that got the new answer) to
// that answer's meta.
export function modelSwitches(messages: Message[]): Map<number, AnswerMeta> {
  const out = new Map<number, AnswerMeta>();
  let prev: string | null = null;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const label = modelLabel(m.meta);
    if (prev !== null && label !== prev) {
      out.set(i > 0 && messages[i - 1].role === "user" ? i - 1 : i, m.meta);
    }
    prev = label;
  }
  return out;
}

// Questions where conversation memory differs from the question before it
// (memory starts on), mapped to the new state, so the views can mark the change.
export function memorySwitches(messages: Message[]): Map<number, boolean> {
  const out = new Map<number, boolean>();
  let prev = true;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (m.memory !== prev) out.set(i, m.memory);
    prev = m.memory;
  }
  return out;
}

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
  const [conversations, setConversations] = useState<Conversation[]>([
    { id: "chat-1", title: "New chat", root: null },
  ]);
  const [activeId, setActiveId] = useState("chat-1");
  const [pending, setPending] = useState<{ chatId: string; versionId: string } | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [modelsError, setModelsError] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [agentic, setAgentic] = useState(false);
  const [topK, setTopK] = useState(5);
  const [renderMarkdown, setRenderMarkdown] = useState(true);
  const [memory, setMemory] = useState(true);
  const [focus, setFocus] = useState<Focus | null>(null);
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
  const messages = pathMessages(active.root);

  function makeId(prefix: string) {
    return `${prefix}-${nextId.current++}`;
  }

  function updateRoot(chatId: string, change: (root: Turn | null) => Turn | null) {
    setConversations((cs) => cs.map((c) => (c.id === chatId ? { ...c, root: change(c.root) } : c)));
  }

  function newChat() {
    if (!active.root) return; // already on an empty chat
    const id = makeId("chat");
    setConversations((cs) => [{ id, title: "New chat", root: null }, ...cs]);
    setActiveId(id);
  }

  // Sends one question and stores the answer on that exact version, even if
  // the user switches chats or versions while waiting.
  async function ask(chatId: string, versionId: string, question: string, history: HistoryTurn[]) {
    setPending({ chatId, versionId });
    const started = performance.now();
    const setReply = (reply: Reply, result: AskResult | null = null) =>
      updateRoot(chatId, (r) => updateVersion(r, versionId, (v) => ({ ...v, reply, result })));

    try {
      const res = await fetch(`${API_URL}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: topK,
          mode: agentic ? "agentic" : "single_pass",
          ...(selection ?? {}),
          history,
        }),
      });

      if (!res.ok) {
        setReply({ role: "error", content: await errorMessage(res) });
        return;
      }

      const data = await res.json();
      const cited = citedIndices(data.answer);
      const citations: Citation[] = data.citations ?? [];
      const meta: AnswerMeta = {
        provider: data.provider ?? "unknown",
        model: data.model ?? "unknown",
        reportedModel: data.reported_model ?? null,
        inputTokens: data.input_tokens ?? null,
        outputTokens: data.output_tokens ?? null,
        loadSeconds: data.load_seconds ?? null,
        latencyMs: Math.round(performance.now() - started),
      };
      setReply(
        {
          role: "assistant",
          content: data.answer,
          citations: citations.filter((x) => cited.includes(x.index)),
          meta,
          unknownCitations: cited.filter((n) => !citations.some((x) => x.index === n)),
        },
        {
          question,
          answer: data.answer,
          mode: data.mode,
          meta,
          citations,
          passages: data.passages ?? [],
          trace: data.trace ?? [],
          cited,
          searchQuery: data.search_query ?? null,
          historyTurns: history.length,
        }
      );
    } catch {
      setReply({ role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` });
    } finally {
      setPending(null);
    }
  }

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || pending) return;
    const chatId = active.id;
    const versionId = makeId("v");
    const history = memory ? historyBefore(active.root, null) : [];
    const turn: Turn = {
      id: makeId("t"),
      versions: [{ id: versionId, question, memory, reply: null, result: null, next: null }],
      active: 0,
    };
    setConversations((cs) =>
      cs.map((c) =>
        c.id === chatId
          ? { ...c, title: c.root ? c.title : question.slice(0, 40), root: appendTurn(c.root, turn) }
          : c
      )
    );
    await ask(chatId, versionId, question, history);
  }

  // Saves the edit as a new version of that question and asks it. Earlier
  // versions, with everything below them, stay reachable with the arrows.
  async function editQuestion(turnId: string, raw: string) {
    const question = raw.trim();
    if (!question || pending) return;
    const chatId = active.id;
    const versionId = makeId("v");
    const history = memory ? historyBefore(active.root, turnId) : [];
    updateRoot(chatId, (r) =>
      updateTurn(r, turnId, (t) => ({
        ...t,
        versions: [...t.versions, { id: versionId, question, memory, reply: null, result: null, next: null }],
        active: t.versions.length,
      }))
    );
    await ask(chatId, versionId, question, history);
  }

  // Opens a search hit: switches to its chat and branch, then flags it so the
  // view scrolls to it and highlights it briefly.
  function reveal(chatId: string, versionId: string, role: "question" | "answer") {
    setActiveId(chatId);
    updateRoot(chatId, (r) => activateVersion(r, versionId));
    const nonce = nextId.current++;
    setFocus({ versionId, role, nonce });
    setTimeout(() => setFocus((f) => (f?.nonce === nonce ? null : f)), 2500);
  }

  function switchVersion(turnId: string, delta: number) {
    updateRoot(active.id, (r) =>
      updateTurn(r, turnId, (t) => ({
        ...t,
        active: Math.min(t.versions.length - 1, Math.max(0, t.active + delta)),
      }))
    );
  }

  return (
    <ChatContext.Provider
      value={{
        conversations,
        activeId: active.id,
        activeTitle: active.title,
        messages,
        lastResult: latestResult(active.root),
        loading:
          pending?.chatId === active.id && messages.some((m) => m.versionId === pending.versionId),
        busy: pending !== null,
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
        memory,
        setMemory,
        focus,
        reveal,
        send,
        editQuestion,
        switchVersion,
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
