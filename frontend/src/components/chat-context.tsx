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
import { applyStage, readAnswerStream, StreamError, type ProgressStep } from "./progress";
import { fetchCollections, type Collection } from "./documents-api";
import { applyRegion, REGIONS, type Clock } from "./locale";
import { API_URL } from "./access";

export type Citation = { index: number; label: string };
export type Passage = {
  index: number;
  source: string;
  page: string;
  location?: string; // "page 4", or "line 12" (and its section) in a text file
  text: string;
  distance?: number | null; // similarity distance from the question (lower = closer)
  ocr?: boolean; // read with OCR (a scanned page or an image)
  found_by?: "meaning" | "keywords" | "both" | null; // hybrid search: how it was found
  rerank_score?: number | null; // reranker relevance (higher = closer)
};
export type TraceStep = {
  step: number;
  type: string;
  tool?: string | null;
  query?: string | null;
  k?: number | null;
  ms?: number | null; // how long this search (or the final answer) took
  decide_ms?: number | null; // how long the model took to decide on this step
  results?: number | null; // passages this search returned
  new?: number | null; // of those, passages not seen in earlier searches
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
  freeform?: boolean; // answered in Freeform mode: the model's own knowledge, not the user's files
};

export type AskResult = {
  instructions?: string | null; // whose instructions the model got: "default", "added", "replaced"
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
  timings?: Record<string, number> | null; // milliseconds per stage: route, rewrite, retrieve, generate
  notes?: string[]; // what DocuRAG corrected along the way (a rerouted reply, a rewrite thrown out)
  within?: ChatScope | null; // the documents it was asked within (none: the whole library)
  askedAt?: number; // when it was asked (shown only as Settings > Date & time allows)
};

export type HistoryTurn = { question: string; answer: string; freeform: boolean; files?: string[] };
export type FileStatus = "new" | "same" | "changed"; // was an attached file already in the library?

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
  freeform?: boolean; // asked in Freeform mode (the model's own knowledge, no files)
  scope?: ChatScope | null; // the documents it was asked within (none: the whole library)
  files?: string[]; // files added from the chat just before this question
  fileStatus?: Record<string, FileStatus>; // whether each was already in the library
  askedAt?: number; // ms since epoch; missing on chats saved before timestamps
  answeredAt?: number;
  reply: Reply | null;
  result: AskResult | null;
  next: Turn | null;
};

// One question slot, holding every version of that question.
export type Turn = { id: string; versions: Version[]; active: number };

export type RailTab = "Trace" | "Citations" | "Backend" | "Controls";
export type Inspected = { versionId: string; index: number; nonce: number }; // a clicked citation

// Any version in the tree, on the shown branch or not.
export function findVersion(turn: Turn | null, id: string): Version | null {
  if (!turn) return null;
  for (const v of turn.versions) {
    if (v.id === id) return v;
    const found = findVersion(v.next, id);
    if (found) return found;
  }
  return null;
}

// Which documents a chat asks within: a collection by name, or files picked by
// hand. No scope (or an empty list of documents) means the whole library.
export type ChatScope = { collection: string | null; documents: string[] };

export type Conversation = {
  id: string;
  title: string;
  root: Turn | null;
  freeform?: boolean; // Freeform mode
  scope?: ChatScope | null; // ask within these documents only
  pendingFiles?: string[]; // files added from the chat, shown above the composer until the next question
  pendingFileStatus?: Record<string, FileStatus>;
};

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
      freeform?: boolean; // asked in Freeform mode
      scope?: ChatScope | null; // the documents it was asked within
      files?: string[]; // files added from the chat just before it
      fileStatus?: Record<string, FileStatus>;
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
  progress: ProgressStep[]; // the stages of that answer so far
  streamed: string; // the answer so far, as the model writes it (empty until it starts)
  busy: boolean; // any chat is waiting (one request at a time)
  newChat: () => void;
  selectChat: (id: string) => void;
  deleteChat: (id: string) => void;
  prefs: Settings; // every saved preference, for Settings and the views
  setPref: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  openSection: (id: string) => void; // expand a card (from a link), whatever its saved state
  touchSection: (id: string) => void; // note that something in a Settings section was changed
  freeform: boolean; // the open chat is in Freeform mode
  setFreeform: (value: boolean) => void;
  scope: ChatScope | null; // the documents the open chat asks within
  setScope: (value: ChatScope | null) => void;
  pendingFiles: string[]; // files added from the chat, waiting for the next question
  pendingFileStatus: Record<string, FileStatus>;
  addPendingFiles: (names: string[], status?: Record<string, FileStatus>) => void;
  removePendingFile: (name: string) => void;
  collections: Collection[] | null; // null until they've been loaded
  reloadCollections: () => void;
  importChats: (raw: unknown) => number; // merges a backup; returns chats added, throws if it isn't one
  clearChats: () => void;
  saveStatus: SaveStatus; // whether chats could be saved in the browser
  view: View;
  setView: (value: View) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (value: boolean) => void;
  railCollapsed: boolean;
  setRailCollapsed: (value: boolean) => void;
  railTab: RailTab;
  setRailTab: (tab: RailTab) => void;
  inspected: Inspected | null; // the citation last clicked in an answer
  inspectedResult: AskResult | null; // that answer's result, for the right rail
  inspectCitation: (versionId: string, index: number) => void;
  inspectAnswer: (versionId: string) => void; // show that question's Trace in the Activity panel
  clearInspect: () => void;
  providers: ProviderInfo[] | null;
  reloadModels: () => void; // after a model is added or removed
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
  send: (question: string, extra?: { files?: string[]; fileStatus?: Record<string, FileStatus>; scope?: ChatScope | null }) => Promise<void>;
  stop: () => void; // cancel the answer being waited for
  editQuestion: (turnId: string, text: string) => Promise<void>;
  retry: (turnId: string) => Promise<void>; // ask the shown question again as a new version
  switchVersion: (turnId: string, delta: number) => void;
};

export { API_URL } from "./access"; // the access module also adds the key to every request to the API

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
      freeform: version.freeform,
      scope: version.scope ?? null,
      files: version.files?.length ? version.files : undefined,
      fileStatus: version.fileStatus,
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
    if (version.reply?.role === "assistant" && version.reply.content.trim()) // an empty answer tells the model nothing
      out.push({ question: version.question, answer: version.reply.content, freeform: !!version.freeform, ...(version.files?.length ? { files: version.files } : {}) });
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

// Questions where the mode differs from the question before it (chats start in
// Sourced mode), mapped to "is Freeform", so the views can mark the switch.
export function modeSwitches(messages: Message[]): Map<number, boolean> {
  const out = new Map<number, boolean>();
  let prev = false;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const freeform = !!m.freeform;
    if (freeform !== prev) out.set(i, freeform);
    prev = freeform;
  }
  return out;
}

// Where the documents a chat asks within change, on the shown branch: the
// message index and the new scope (null: back to the whole library).
export function scopeSwitches(messages: Message[]): Map<number, ChatScope | null> {
  const out = new Map<number, ChatScope | null>();
  const key = (sc: ChatScope | null | undefined) => (sc ? `${sc.collection ?? ""}|${[...sc.documents].sort().join("|")}` : "");
  let prev = "";
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "user" || m.freeform) continue; // Freeform doesn't use your files
    const k = key(m.scope);
    if (k !== prev) out.set(i, m.scope ?? null);
    prev = k;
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

export type Settings = {
  agentic: boolean;
  topK: number;
  renderMarkdown: boolean;
  memory: boolean;
  smallTalk: boolean;
  selection: Selection | null;
  view: View;
  sidebarCollapsed: boolean;
  railCollapsed: boolean;
  textSize: "small" | "default" | "large";
  motion: "system" | "reduce"; // "reduce" turns animations off even if the system allows them
  showDetails: boolean; // tokens and timing under answers
  newChatFreeform: boolean; // new chats start in Freeform mode
  memoryTurns: number; // earlier turns sent as memory (1-10)
  showCitationNotes: boolean; // citation-check warnings under answers
  showUncitedNotes: boolean; // uncited-statement notes under answers
  // Privacy: anything that reveals when or where DocuRAG is used, or what's in it
  showFileDates: boolean; // added / indexed / modified dates on the Documents page (off by default)
  // Date & time: how every date and time in DocuRAG is written
  timeZone: string; // "local" or an IANA zone like "America/New_York"
  dateFormat: "relative" | "date" | "iso";
  showClock: boolean; // show the time of day at all (off by default)
  region: string; // "system", or a region code from locale.ts (English with that region's conventions)
  clock: Clock; // 12- or 24-hour, or the region's
  timesInCopies: boolean; // dates and times in copies and exports (off by default)
  copyAnswer: "answer" | "sources" | "details"; // what the copy button under an answer copies
  showMyAddresses: boolean; // Network tab: this machine's addresses, DNS, and public address (hidden by default)
  showConnectionAddresses: boolean; // Network tab: the addresses DocuRAG connected to (shown by default)
  stripMetadata: boolean; // remove author, software, dates, camera, and location details from files as they're added
  speechVoice: string | null; // read-aloud voice (an on-device voice's URI), or the system default
  speechRate: number; // read-aloud speed, 0.75 to 1.75
  chatSort: "newest" | "active" | "oldest" | "az"; // order of the sidebar's chat list
  chatFilter: { mode: "all" | "sourced" | "freeform"; model: string | null; withFiles: boolean }; // which chats the list shows
  showActivity: boolean; // questions-per-day chart on Insights (off by default)
  showSystemDetails: boolean; // platform, Python version, hardware on Insights
  showMessageTimes: boolean; // "5 minutes ago" on hover under messages
  showDocNames: boolean; // document names in Insights charts (off: "Document 1, 2...")
  collapsedSections: string[]; // ids of collapsed cards, remembered across visits
  settingsOrder: "suggested" | "az" | "za" | "recent"; // how Settings orders its sections
  recentSections: string[]; // Settings sections, most recently changed first (names only, no times)
  railSplit: boolean; // Activity panel split into two halves
  railLowerTab: RailTab; // the lower half's tab when split
  instructionsMode: "off" | "add" | "replace"; // your own instructions (Settings > Answers)
  instructionsText: string;
  defaultModel: Selection | null; // the model new chats start with; null: the one used last
  think: boolean; // let thinking models (e.g. Qwen3.5) think before answering; slower
  streamText: boolean; // show the answer as it's written, piece by piece
  insightsHidden: string[]; // Insights cards hidden with the Cards menu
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
  textSize: "default",
  motion: "system",
  showDetails: true,
  newChatFreeform: false,
  memoryTurns: 6,
  showCitationNotes: true,
  showUncitedNotes: true,
  showFileDates: false,
  timeZone: "local",
  dateFormat: "relative",
  showClock: false,
  region: "system",
  clock: "region",
  timesInCopies: false,
  copyAnswer: "sources",
  showMyAddresses: false,
  showConnectionAddresses: true,
  stripMetadata: false,
  speechVoice: null,
  speechRate: 1,
  chatSort: "newest",
  chatFilter: { mode: "all", model: null, withFiles: false },
  showActivity: false,
  showSystemDetails: true,
  showMessageTimes: true,
  showDocNames: true,
  collapsedSections: [],
  settingsOrder: "suggested",
  recentSections: [],
  railSplit: false,
  railLowerTab: "Citations",
  instructionsMode: "off",
  instructionsText: "",
  defaultModel: null,
  think: false,
  streamText: true,
  insightsHidden: [],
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
// "local", or a time zone this browser knows (a saved zone could come from another machine).
function validTimeZone(zone: string): boolean {
  if (zone === "local") return true;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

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
    textSize: r.textSize === "small" || r.textSize === "large" ? r.textSize : "default",
    motion: r.motion === "reduce" ? "reduce" : "system",
    showDetails: bool(r.showDetails, DEFAULT_SETTINGS.showDetails),
    newChatFreeform: bool(r.newChatFreeform, DEFAULT_SETTINGS.newChatFreeform),
    memoryTurns:
      typeof r.memoryTurns === "number" && r.memoryTurns >= 1 && r.memoryTurns <= 10
        ? Math.round(r.memoryTurns)
        : DEFAULT_SETTINGS.memoryTurns,
    showCitationNotes: bool(r.showCitationNotes, DEFAULT_SETTINGS.showCitationNotes),
    showUncitedNotes: bool(r.showUncitedNotes, DEFAULT_SETTINGS.showUncitedNotes),
    showFileDates: bool(r.showFileDates, DEFAULT_SETTINGS.showFileDates),
    timeZone: typeof r.timeZone === "string" && validTimeZone(r.timeZone) ? r.timeZone : "local",
    // "datetime" (before the time of day was its own switch) becomes "date", with the time of day left off
    dateFormat: r.dateFormat === "date" || r.dateFormat === "iso" || r.dateFormat === "relative" ? r.dateFormat : r.dateFormat === "datetime" ? "date" : DEFAULT_SETTINGS.dateFormat,
    showClock: bool(r.showClock, DEFAULT_SETTINGS.showClock),
    region: typeof r.region === "string" && (r.region === "system" || REGIONS.includes(r.region)) ? r.region : DEFAULT_SETTINGS.region,
    clock: r.clock === "12" || r.clock === "24" || r.clock === "region" ? r.clock : DEFAULT_SETTINGS.clock,
    timesInCopies: bool(r.timesInCopies, DEFAULT_SETTINGS.timesInCopies),
    copyAnswer: r.copyAnswer === "answer" || r.copyAnswer === "details" || r.copyAnswer === "sources" ? r.copyAnswer : DEFAULT_SETTINGS.copyAnswer,
    showMyAddresses: bool(r.showMyAddresses, DEFAULT_SETTINGS.showMyAddresses),
    showConnectionAddresses: bool(r.showConnectionAddresses, DEFAULT_SETTINGS.showConnectionAddresses),
    stripMetadata: bool(r.stripMetadata, DEFAULT_SETTINGS.stripMetadata),
    speechVoice: typeof r.speechVoice === "string" ? r.speechVoice.slice(0, 300) : null,
    speechRate: typeof r.speechRate === "number" && r.speechRate >= 0.75 && r.speechRate <= 1.75 ? r.speechRate : 1,
    chatSort: r.chatSort === "active" || r.chatSort === "oldest" || r.chatSort === "az" ? r.chatSort : "newest",
    chatFilter: {
      mode: r.chatFilter?.mode === "sourced" || r.chatFilter?.mode === "freeform" ? r.chatFilter.mode : "all",
      model: typeof r.chatFilter?.model === "string" ? r.chatFilter.model.slice(0, 200) : null,
      withFiles: bool(r.chatFilter?.withFiles, false),
    },
    showActivity: bool(r.showActivity, DEFAULT_SETTINGS.showActivity),
    showSystemDetails: bool(r.showSystemDetails, DEFAULT_SETTINGS.showSystemDetails),
    showMessageTimes: bool(r.showMessageTimes, DEFAULT_SETTINGS.showMessageTimes),
    showDocNames: bool(r.showDocNames, DEFAULT_SETTINGS.showDocNames),
    collapsedSections: Array.isArray(r.collapsedSections)
      ? r.collapsedSections.filter((x): x is string => typeof x === "string").slice(0, 50)
      : [],
    settingsOrder: r.settingsOrder === "az" || r.settingsOrder === "za" || r.settingsOrder === "recent" ? r.settingsOrder : "suggested",
    recentSections: Array.isArray(r.recentSections)
      ? r.recentSections.filter((x): x is string => typeof x === "string").slice(0, 20)
      : [],
    railSplit: bool(r.railSplit, DEFAULT_SETTINGS.railSplit),
    railLowerTab: r.railLowerTab === "Trace" || r.railLowerTab === "Backend" || r.railLowerTab === "Controls" ? r.railLowerTab : "Citations",
    instructionsMode: r.instructionsMode === "add" || r.instructionsMode === "replace" ? r.instructionsMode : "off",
    instructionsText: typeof r.instructionsText === "string" ? r.instructionsText.slice(0, 4000) : "",
    defaultModel:
      r.defaultModel && typeof r.defaultModel.provider === "string" && typeof r.defaultModel.model === "string"
        ? { provider: r.defaultModel.provider, model: r.defaultModel.model }
        : null,
    think: bool(r.think, DEFAULT_SETTINGS.think),
    streamText: bool(r.streamText, DEFAULT_SETTINGS.streamText),
    insightsHidden: Array.isArray(r.insightsHidden) ? r.insightsHidden.filter((x): x is string => typeof x === "string").slice(0, 20) : [],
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

// A saved scope, ignoring anything that isn't the shape we expect (chats can
// come from a backup made by another version).
export function chatScope(chat: Conversation | undefined): ChatScope | null {
  const scope = chat?.scope;
  if (!scope || typeof scope !== "object" || !Array.isArray(scope.documents)) return null;
  const documents = scope.documents.filter((d): d is string => typeof d === "string");
  if (documents.length === 0) return null;
  return { collection: typeof scope.collection === "string" ? scope.collection : null, documents };
}

// How the scope reads on a button or chip.
export function scopeLabel(scope: ChatScope | null): string {
  if (!scope) return "All documents";
  if (scope.collection) return scope.collection;
  return `${scope.documents.length} document${scope.documents.length === 1 ? "" : "s"}`;
}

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
  applyRegion(settings.region, settings.clock); // see locale.ts: same values for every view in this render
  const { conversations, activeId } = saved;
  const { selection, agentic, topK, renderMarkdown, memory } = settings;
  const [pending, setPending] = useState<{ chatId: string; versionId: string } | null>(null);
  const [progress, setProgress] = useState<ProgressStep[]>([]); // stages of the answer being made (not saved)
  const [streamed, setStreamed] = useState(""); // the answer as it's written (not saved; the result replaces it)
  const [railTab, setRailTab] = useState<RailTab>("Trace");
  const [inspected, setInspected] = useState<Inspected | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [modelsVersion, setModelsVersion] = useState(0); // bump to reload the model list
  const [modelsError, setModelsError] = useState(false);
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [collectionsVersion, setCollectionsVersion] = useState(0); // bump to reload them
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
  }, [modelsVersion]);

  useEffect(() => {
    let cancelled = false;
    fetchCollections()
      .then((list) => {
        if (!cancelled) setCollections(list);
      })
      .catch(() => {
        if (!cancelled) setCollections([]); // the API may not be running yet
      });
    return () => {
      cancelled = true;
    };
  }, [collectionsVersion]);

  const active = conversations.find((c) => c.id === activeId) ?? conversations[0];
  const messages = pathMessages(active.root);

  function updateRoot(chatId: string, change: (root: Turn | null) => Turn | null) {
    setConversations((cs) => cs.map((c) => (c.id === chatId ? { ...c, root: change(c.root) } : c)));
  }

  function newChat() {
    // New chats start with the default model, if one is chosen and available.
    if (settings.defaultModel && providers && isUsable(settings.defaultModel, providers)) setSetting("selection", settings.defaultModel);
    if (!active.root) return; // already on an empty chat
    const id = makeId("chat");
    const freeform = settings.newChatFreeform;
    chatStore.set((s) => ({ ...s, conversations: [{ id, title: "New chat", root: null, freeform }, ...s.conversations], activeId: id }));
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
  async function ask(chatId: string, versionId: string, question: string, history: HistoryTurn[], freeform: boolean,
                     scope: ChatScope | null = null, attachments: { name: string; status: FileStatus | null }[] = []) {
    const sources = freeform ? null : (scope?.documents ?? null);
    const askedAt = Date.now();
    setPending({ chatId, versionId });
    setProgress([]);
    setStreamed("");
    const controller = new AbortController();
    abort.current = controller;
    const started = performance.now();
    const setReply = (reply: Reply, result: AskResult | null = null) =>
      updateRoot(chatId, (r) => updateVersion(r, versionId, (v) => ({ ...v, reply, result, answeredAt: Date.now() })));

    try {
      const res = await fetch(`${API_URL}/ask/stream`, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          top_k: topK,
          mode: freeform ? "freeform" : agentic ? "agentic" : "single_pass",
          ...(selection ?? {}),
          history,
          route: settings.smallTalk,
          think: settings.think,
          stream_text: settings.streamText,
          ...(sources && sources.length > 0 ? { sources } : {}),
          ...(attachments.length ? { attachments } : {}),
          ...(settings.instructionsMode !== "off" && settings.instructionsText.trim()
            ? { instructions: { mode: settings.instructionsMode, text: settings.instructionsText } }
            : {}),
        }),
      });

      if (!res.ok) {
        setReply({ role: "error", content: await errorMessage(res) });
        return;
      }

      // Each stage as it happens, then the answer (the same fields as /ask).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await readAnswerStream(
        res,
        (e) => setProgress((steps) => applyStage(steps, e, performance.now())),
        ({ text, reset }) => setStreamed((shown) => (reset ? "" : shown + text))
      );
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
        freeform: data.mode === "freeform",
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
          uncited: meta.freeform ? [] : uncitedStatements(data.answer, data.passages ?? []), // replies without a search too: they shouldn't state facts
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
          instructions: data.instructions ?? null,
          timings: data.timings ?? null,
          notes: Array.isArray(data.notes) ? data.notes.filter((n: unknown): n is string => typeof n === "string") : [],
          within: freeform ? null : scope,
          askedAt,
        }
      );
    } catch (e) {
      setReply(
        controller.signal.aborted
          ? { role: "error", content: "You stopped this answer." }
          : e instanceof StreamError
            ? { role: "error", content: e.message }
            : { role: "error", content: `Couldn't reach the API at ${API_URL}. Is it running?` }
      );
    } finally {
      if (abort.current === controller) abort.current = null;
      setPending(null);
      setStreamed(""); // the stored answer takes over (cleaned up, with its citations)
    }
  }

  function stop() {
    abort.current?.abort();
  }

  async function send(raw: string, extra: { files?: string[]; fileStatus?: Record<string, FileStatus>; scope?: ChatScope | null } = {}) {
    setInspected(null); // the rail follows the new answer
    const question = raw.trim();
    if (!question || pending) return;
    const chatId = active.id;
    const versionId = makeId("v");
    const history = memory ? historyBefore(active.root, null, settings.memoryTurns) : [];
    const freeform = !!active.freeform;
    const attached = [...new Set([...(active.pendingFiles ?? []), ...(extra.files ?? [])])];
    const files = attached.length ? attached : undefined;
    const fileStatus = files ? { ...(active.pendingFileStatus ?? {}), ...(extra.fileStatus ?? {}) } : undefined;
    const scope = extra.scope !== undefined ? extra.scope : chatScope(active); // attached files can narrow this one question
    const turn: Turn = {
      id: makeId("t"),
      versions: [{ id: versionId, question, memory, freeform, scope, files, fileStatus, askedAt: Date.now(), reply: null, result: null, next: null }],
      active: 0,
    };
    setConversations((cs) =>
      cs.map((c) =>
        c.id === chatId
          ? { ...c, title: c.root ? c.title : question.slice(0, 40), root: appendTurn(c.root, turn), pendingFiles: [], pendingFileStatus: {} }
          : c
      )
    );
    await ask(chatId, versionId, question, history, freeform, scope, (files ?? []).map((name) => ({ name, status: fileStatus?.[name] ?? null })));
  }

  // Saves the edit as a new version of that question and asks it. Earlier
  // versions, with everything below them, stay reachable with the arrows.
  async function editQuestion(turnId: string, raw: string) {
    setInspected(null);
    const question = raw.trim();
    if (!question || pending) return;
    const chatId = active.id;
    const versionId = makeId("v");
    const history = memory ? historyBefore(active.root, turnId, settings.memoryTurns) : [];
    const freeform = !!active.freeform;
    const before = activePath(active.root).find((p) => p.turn.id === turnId)?.version;
    const files = before?.files; // added before this question
    const fileStatus = before?.fileStatus;
    updateRoot(chatId, (r) =>
      updateTurn(r, turnId, (t) => ({
        ...t,
        versions: [...t.versions, { id: versionId, question, memory, freeform, scope: chatScope(active), files, fileStatus, askedAt: Date.now(), reply: null, result: null, next: null }],
        active: t.versions.length,
      }))
    );
    await ask(chatId, versionId, question, history, freeform, chatScope(active), (files ?? []).map((name) => ({ name, status: fileStatus?.[name] ?? null })));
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
        progress,
        streamed,
        busy: pending !== null,
        newChat,
        selectChat: setActiveId,
        deleteChat,
        prefs: settings,
        setPref: setSetting,
        openSection: (id) =>
          settingsStore.set((s) => (s.collapsedSections.includes(id) ? { ...s, collapsedSections: s.collapsedSections.filter((x) => x !== id) } : s)),
        touchSection: (id) =>
          settingsStore.set((s) => (s.recentSections[0] === id ? s : { ...s, recentSections: [id, ...s.recentSections.filter((x) => x !== id)].slice(0, 20) })),
        freeform: !!active.freeform,
        setFreeform: (v) => setConversations((cs) => cs.map((c) => (c.id === active.id ? { ...c, freeform: v } : c))),
        scope: chatScope(active),
        setScope: (v) => setConversations((cs) => cs.map((c) => (c.id === active.id ? { ...c, scope: v } : c))),
        pendingFiles: active.pendingFiles ?? [],
        pendingFileStatus: active.pendingFileStatus ?? {},
        addPendingFiles: (names, status = {}) =>
          setConversations((cs) =>
            cs.map((c) =>
              c.id === active.id
                ? { ...c, pendingFiles: [...new Set([...(c.pendingFiles ?? []), ...names])], pendingFileStatus: { ...(c.pendingFileStatus ?? {}), ...status } }
                : c
            )
          ),
        removePendingFile: (name) =>
          setConversations((cs) =>
            cs.map((c) => (c.id === active.id ? { ...c, pendingFiles: (c.pendingFiles ?? []).filter((n) => n !== name) } : c))
          ),
        collections,
        reloadCollections: () => setCollectionsVersion((n) => n + 1),
        importChats,
        clearChats,
        saveStatus,
        view: settings.view,
        setView: (v) => setSetting("view", v),
        sidebarCollapsed: settings.sidebarCollapsed,
        setSidebarCollapsed: (v) => setSetting("sidebarCollapsed", v),
        railCollapsed: settings.railCollapsed,
        setRailCollapsed: (v) => setSetting("railCollapsed", v),
        railTab,
        setRailTab,
        inspected,
        inspectedResult: inspected ? (findVersion(active.root, inspected.versionId)?.result ?? null) : null,
        inspectCitation: (versionId, index) => {
          setInspected((p) => ({ versionId, index, nonce: (p?.nonce ?? 0) + 1 }));
          // If Citations is already showing in the lower half of a split panel, it stays there.
          if (!(settings.railSplit && settings.railLowerTab === "Citations")) setRailTab("Citations");
          setSetting("railCollapsed", false);
        },
        inspectAnswer: (versionId) => {
          setInspected((p) => ({ versionId, index: -1, nonce: (p?.nonce ?? 0) + 1 }));
          if (!(settings.railSplit && settings.railLowerTab === "Trace")) setRailTab("Trace");
          setSetting("railCollapsed", false);
        },
        clearInspect: () => setInspected(null),
        providers,
        modelsError,
        selection,
        setSelection: (v) => setSetting("selection", v),
        reloadModels: () => setModelsVersion((v) => v + 1),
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
