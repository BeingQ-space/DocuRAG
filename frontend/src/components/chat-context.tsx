"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createMemoryStore, createPersistentStore, type SaveStatus } from "./chat-store";
import { checkCitations, uncitedStatements, type CitationCheck } from "./citation-check";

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
  route?: "chat" | "search" | null; // single-pass routing: "chat" means no documents were searched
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
  citationCheck: CitationCheck[];
  plannerReply?: string | null; // the routing planner's raw reply (single-pass with routing)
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
      citationCheck?: CitationCheck[]; // missing on answers saved before the check existed
      uncited?: string[]; // substantive statements with no citation (searched answers only)
    }
  | { role: "error"; content: string };

// One version of a question. Editing a question adds a version; each version
// keeps its own answer and its own follow-up turns, so switching versions
// switches the whole conversation below it.
export type Version = {
  id: string;
  question: string;
  memory: boolean; // whether conversation memory was on when it was sent
  askedAt?: number; // ms since epoch; missing on chats saved before timestamps
  answeredAt?: number;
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
      at?: number; // when it was asked
    }
  | ({ versionId: string; turnId: string; at?: number } & Reply); // at: when the reply arrived

export type ProviderInfo = {
  provider: string;
  available: boolean;
  models: string[];
  note: string | null;
};

export type Selection = { provider: string; model: string };

export type View = "chat" | "terminal";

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
  deleteChat: (id: string) => void;
  importChats: (raw: unknown) => number; // merges a backup; returns chats added, throws if it isn't one
  clearChats: () => void;
  saveStatus: SaveStatus; // whether chats could be saved in the browser
  view: View;
  setView: (value: View) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (value: boolean) => void;
  railCollapsed: boolean;
  setRailCollapsed: (value: boolean) => void;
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
  smallTalk: boolean; // single-pass: answer small talk without a document search
  setSmallTalk: (value: boolean) => void;
  focus: Focus | null; // a message to scroll to and highlight (from search)
  reveal: (chatId: string, versionId: string, role: "question" | "answer") => void;
  send: (question: string) => Promise<void>;
  stop: () => void; // cancel the answer being waited for
  editQuestion: (turnId: string, text: string) => Promise<void>;
  retry: (turnId: string) => Promise<void>; // ask the shown question again as a new version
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
      at: version.askedAt,
    });
    if (version.reply) out.push({ ...version.reply, versionId: version.id, turnId: turn.id, at: version.answeredAt });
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

function isUsable(sel: Selection | null, providers: ProviderInfo[]): sel is Selection {
  return !!sel && providers.some((p) => p.provider === sel.provider && p.available && p.models.includes(sel.model));
}

// ---------- saving in the browser ----------

type SavedChats = { v: 1; conversations: Conversation[]; activeId: string };

type Settings = {
  agentic: boolean;
  topK: number;
  renderMarkdown: boolean;
  memory: boolean;
  smallTalk: boolean;
  selection: Selection | null;
  view: View;
  sidebarCollapsed: boolean;
  railCollapsed: boolean;
};

const DEFAULT_CHATS: SavedChats = {
  v: 1,
  conversations: [{ id: "chat-1", title: "New chat", root: null }],
  activeId: "chat-1",
};

const DEFAULT_SETTINGS: Settings = {
  agentic: false,
  topK: 5,
  renderMarkdown: true,
  memory: true,
  smallTalk: true,
  selection: null,
  view: "chat",
  sidebarCollapsed: false,
  railCollapsed: false,
};

// Answers still pending when the page closed can never arrive; say so.
function markInterrupted(turn: Turn | null): Turn | null {
  if (!turn) return null;
  return {
    ...turn,
    versions: turn.versions.map((v) => ({
      ...v,
      memory: v.memory ?? true,
      reply: v.reply ?? { role: "error", content: "Interrupted: the page was closed or reloaded before the answer arrived." },
      next: markInterrupted(v.next),
    })),
  };
}

// Checks saved chats before using them; anything unexpected means start fresh.
export function reviveChats(raw: unknown): SavedChats | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<SavedChats>;
  if (r.v !== 1 || !Array.isArray(r.conversations) || r.conversations.length === 0) return null;
  const valid = r.conversations.every(
    (c) => c && typeof c.id === "string" && typeof c.title === "string" && (c.root === null || typeof c.root === "object")
  );
  if (!valid) return null;
  const conversations = r.conversations.map((c) => ({ ...c, root: markInterrupted(c.root) }));
  const activeId = conversations.some((c) => c.id === r.activeId) ? (r.activeId as string) : conversations[0].id;
  return { v: 1, conversations, activeId };
}

// When storage is full: drop retrieved passage texts outside the open chat.
export function shrinkChats(saved: SavedChats): SavedChats {
  const strip = (turn: Turn | null): Turn | null =>
    turn && {
      ...turn,
      versions: turn.versions.map((v) => ({
        ...v,
        result: v.result && { ...v.result, passages: v.result.passages.map((p) => ({ ...p, text: "" })) },
        next: strip(v.next),
      })),
    };
  return {
    ...saved,
    conversations: saved.conversations.map((c) => (c.id === saved.activeId ? c : { ...c, root: strip(c.root) })),
  };
}

// Keeps known settings with the right types; anything else falls back to defaults.
export function reviveSettings(raw: unknown): Settings | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<Settings>;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const sel = r.selection;
  return {
    agentic: bool(r.agentic, DEFAULT_SETTINGS.agentic),
    topK: typeof r.topK === "number" && r.topK >= 1 && r.topK <= 10 ? Math.round(r.topK) : DEFAULT_SETTINGS.topK,
    renderMarkdown: bool(r.renderMarkdown, DEFAULT_SETTINGS.renderMarkdown),
    memory: bool(r.memory, DEFAULT_SETTINGS.memory),
    smallTalk: bool(r.smallTalk, DEFAULT_SETTINGS.smallTalk),
    selection: sel && typeof sel.provider === "string" && typeof sel.model === "string" ? sel : null,
    view: r.view === "terminal" ? "terminal" : "chat",
    sidebarCollapsed: bool(r.sidebarCollapsed, DEFAULT_SETTINGS.sidebarCollapsed),
    railCollapsed: bool(r.railCollapsed, DEFAULT_SETTINGS.railCollapsed),
  };
}

const saveStatusStore = createMemoryStore<SaveStatus>("ok");
const chatStore = createPersistentStore<SavedChats>("docurag.chats.v1", DEFAULT_CHATS, {
  revive: reviveChats,
  shrink: shrinkChats,
  onSave: (status) => saveStatusStore.set(status),
});
const settingsStore = createPersistentStore<Settings>("docurag.settings.v1", DEFAULT_SETTINGS, {
  revive: reviveSettings,
});

// Unique across reloads, so new ids never collide with saved ones.
function makeId(prefix: string) {
  const unique =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${unique}`;
}

// Holds every chat (saved in this browser), the model choice, and answer
// settings, shared by the sidebar, both chat views, and the right rail.
export function ChatProvider({ children }: { children: ReactNode }) {
  const saved = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot, chatStore.getServerSnapshot);
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getServerSnapshot
  );
  const saveStatus = useSyncExternalStore(
    saveStatusStore.subscribe,
    saveStatusStore.getSnapshot,
    saveStatusStore.getServerSnapshot
  );
  const { conversations, activeId } = saved;
  const { selection, agentic, topK, renderMarkdown, memory } = settings;
  const [pending, setPending] = useState<{ chatId: string; versionId: string } | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [modelsError, setModelsError] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const nonce = useRef(1);
  const abort = useRef<AbortController | null>(null);

  function setConversations(change: (cs: Conversation[]) => Conversation[]) {
    chatStore.set((s) => ({ ...s, conversations: change(s.conversations) }));
  }
  function setActiveId(id: string) {
    chatStore.set((s) => ({ ...s, activeId: id }));
  }
  function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    settingsStore.set((s) => ({ ...s, [key]: value }));
  }

  useEffect(() => {
    let cancelled = false;
    async function loadModels() {
      try {
        const res = await fetch(`${API_URL}/models`);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (cancelled) return;
        setProviders(data.providers);
        // Keep a saved choice only if that model can still answer.
        settingsStore.set((s) => ({
          ...s,
          selection: isUsable(s.selection, data.providers) ? s.selection : pickDefault(data.providers, data.default),
        }));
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

  function updateRoot(chatId: string, change: (root: Turn | null) => Turn | null) {
    setConversations((cs) => cs.map((c) => (c.id === chatId ? { ...c, root: change(c.root) } : c)));
  }

  function newChat() {
    if (!active.root) return; // already on an empty chat
    const id = makeId("chat");
    chatStore.set((s) => ({ ...s, conversations: [{ id, title: "New chat", root: null }, ...s.conversations], activeId: id }));
  }

  function importChats(raw: unknown): number {
    const backup = reviveChats(raw);
    if (!backup) throw new Error("This file isn't a DocuRAG chat backup.");
    let added = 0;
    chatStore.set((s) => {
      const have = new Set(s.conversations.map((c) => c.id));
      const fresh = backup.conversations.filter((c) => !have.has(c.id));
      added = fresh.length;
      const kept = s.conversations.filter((c) => c.root !== null); // drop empty "New chat" placeholders
      const conversations = [...fresh, ...kept];
      if (conversations.length === 0) return s;
      return { ...s, conversations, activeId: conversations.some((c) => c.id === s.activeId) ? s.activeId : conversations[0].id };
    });
    return added;
  }

  function clearChats() {
    const fresh = { id: makeId("chat"), title: "New chat", root: null };
    chatStore.set((s) => ({ ...s, conversations: [fresh], activeId: fresh.id }));
  }

  function deleteChat(id: string) {
    chatStore.set((s) => {
      const rest = s.conversations.filter((c) => c.id !== id);
      if (rest.length === 0) {
        const fresh = { id: makeId("chat"), title: "New chat", root: null };
        return { ...s, conversations: [fresh], activeId: fresh.id };
      }
      return { ...s, conversations: rest, activeId: s.activeId === id ? rest[0].id : s.activeId };
    });
  }

  // Sends one question and stores the answer on that exact version, even if
  // the user switches chats or versions while waiting.
  async function ask(chatId: string, versionId: string, question: string, history: HistoryTurn[]) {
    setPending({ chatId, versionId });
    const controller = new AbortController();
    abort.current = controller;
    const started = performance.now();
    const setReply = (reply: Reply, result: AskResult | null = null) =>
      updateRoot(chatId, (r) => updateVersion(r, versionId, (v) => ({ ...v, reply, result, answeredAt: Date.now() })));

    try {
      const res = await fetch(`${API_URL}/ask`, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: topK,
          mode: agentic ? "agentic" : "single_pass",
          ...(selection ?? {}),
          history,
          route: settings.smallTalk,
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
        route: data.route ?? null,
      };
      const citationCheck = checkCitations(data.answer, data.passages ?? []);
      setReply(
        {
          role: "assistant",
          content: data.answer,
          citations: citations.filter((x) => cited.includes(x.index)),
          meta,
          unknownCitations: cited.filter((n) => !citations.some((x) => x.index === n)),
          citationCheck,
          uncited: meta.route === "chat" ? [] : uncitedStatements(data.answer),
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
          citationCheck,
          plannerReply: data.planner_reply ?? null,
        }
      );
    } catch {
      setReply(
        controller.signal.aborted
          ? { role: "error", content: "You stopped this answer." }
          : { role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` }
      );
    } finally {
      if (abort.current === controller) abort.current = null;
      setPending(null);
    }
  }

  function stop() {
    abort.current?.abort();
  }

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || pending) return;
    const chatId = active.id;
    const versionId = makeId("v");
    const history = memory ? historyBefore(active.root, null) : [];
    const turn: Turn = {
      id: makeId("t"),
      versions: [{ id: versionId, question, memory, askedAt: Date.now(), reply: null, result: null, next: null }],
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
        versions: [...t.versions, { id: versionId, question, memory, askedAt: Date.now(), reply: null, result: null, next: null }],
        active: t.versions.length,
      }))
    );
    await ask(chatId, versionId, question, history);
  }

  // Asks the shown version of a question again, as a new version with the same
  // earlier turns, using the model selected now; the arrows flip between answers.
  async function retry(turnId: string) {
    const entry = activePath(active.root).find((p) => p.turn.id === turnId);
    if (entry) await editQuestion(turnId, entry.version.question);
  }

  // Opens a search hit: switches to its chat and branch, then flags it so the
  // view scrolls to it and highlights it briefly.
  function reveal(chatId: string, versionId: string, role: "question" | "answer") {
    setActiveId(chatId);
    updateRoot(chatId, (r) => activateVersion(r, versionId));
    const id = nonce.current++;
    setFocus({ versionId, role, nonce: id });
    setTimeout(() => setFocus((f) => (f?.nonce === id ? null : f)), 2500);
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
        deleteChat,
        importChats,
        clearChats,
        saveStatus,
        view: settings.view,
        setView: (v) => setSetting("view", v),
        sidebarCollapsed: settings.sidebarCollapsed,
        setSidebarCollapsed: (v) => setSetting("sidebarCollapsed", v),
        railCollapsed: settings.railCollapsed,
        setRailCollapsed: (v) => setSetting("railCollapsed", v),
        providers,
        modelsError,
        selection,
        setSelection: (v) => setSetting("selection", v),
        agentic,
        setAgentic: (v) => setSetting("agentic", v),
        topK,
        setTopK: (v) => setSetting("topK", v),
        renderMarkdown,
        setRenderMarkdown: (v) => setSetting("renderMarkdown", v),
        memory,
        setMemory: (v) => setSetting("memory", v),
        smallTalk: settings.smallTalk,
        setSmallTalk: (v) => setSetting("smallTalk", v),
        focus,
        reveal,
        send,
        stop,
        editQuestion,
        retry,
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
