"use client";

import type React from "react";
import { duration, num } from "./locale";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { nearBottom, scrollWithin } from "./scroll";
import {
  PROVIDER_LABEL,
  memorySwitches,
  modeSwitches,
  modelLabel,
  modelSwitches,
  scopeLabel,
  scopeSwitches,
  useChat,
  type AnswerMeta,
  type ChatScope,
} from "./chat-context";
import type { CitationCheck } from "./citation-check";
import { CopyButton, ICON_BUTTON } from "./copy-button";
import { checkDocuments, describeConflict, DOCUMENT_ACCEPT, uploadPdfs, type Conflict, type ConflictChoice } from "./documents-api";
import { TimeAgo } from "./time-ago";
import type { WhenPrefs } from "./dates";
import { answerCopy, questionCopy } from "./copy-text";

// Message actions (time, copy, edit, retry) fade in on hover or keyboard focus.
// On touch screens there's no hover, so they simply stay visible.
const HOVER_REVEAL =
  "transition-opacity duration-200 motion-reduce:transition-none pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";
const MAX_INPUT_HEIGHT = 240; // px; the composer grows up to this, then scrolls

function RetryButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      aria-label="Retry: ask again for a new answer"
      title="Ask again for a new answer (with the model selected now)"
      disabled={disabled}
      onClick={onClick}
      className={ICON_BUTTON}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4.5V9h-4.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
import { Markdown, withCitations } from "./markdown";
import { Collapsible } from "./ui-controls";
import { LiveProgress } from "./live-progress";
import { ScopePicker } from "./collections";
import { FileChips } from "./file-chips";
import { canSpeak, speak, stopSpeaking, useSpeech } from "./speech";
import { Icon } from "./icons";

const APPEAR = "animate-fade-up motion-reduce:animate-none";
const CARET = "\u258f"; // a thin bar at the end of the text still being written

function PencilIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16v4z" strokeLinejoin="round" />
      <path d="M13.5 6.5l4 4" strokeLinecap="round" />
    </svg>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function tokenCount(meta: AnswerMeta): number | null {
  if (meta.inputTokens === null && meta.outputTokens === null) return null;
  return (meta.inputTokens ?? 0) + (meta.outputTokens ?? 0);
}

// Which model answered (as the provider reported it), tokens, load time, speed.
// Read aloud: speaks the answer with an on-device voice. While it speaks, the
// button becomes Stop and shows how far along it is.
function ReadAloudButton({ id, text }: { id: string; text: string }) {
  const { prefs } = useChat();
  const speech = useSpeech();
  if (!canSpeak()) return null;
  const mine = speech.id === id;
  return (
    <button
      type="button"
      aria-pressed={mine}
      aria-label={mine ? "Stop reading aloud" : "Read aloud"}
      title={mine ? `Stop reading (part ${speech.part + 1} of ${speech.parts})` : "Read aloud"}
      onClick={() => (mine ? stopSpeaking() : speak(id, text, { voice: prefs.speechVoice, rate: prefs.speechRate }))}
      className={`${ICON_BUTTON} ${mine ? "text-accent" : ""}`}
    >
      {mine ? (
        <span className="flex items-center gap-1">
          <span aria-hidden="true" className="flex h-3 items-end gap-[2px]">
            {[0, 1, 2].map((b) => (
              <span key={b} className="w-[2px] animate-pulse rounded-full bg-current motion-reduce:animate-none" style={{ height: `${6 + ((b * 5 + speech.part * 3) % 7)}px`, animationDelay: `${b * 150}ms` }} />
            ))}
          </span>
          <Icon name="stop" size={11} />
        </span>
      ) : (
        <Icon name="speaker" size={14} />
      )}
    </button>
  );
}

function AnswerFooter({
  meta,
  copyText,
  at,
  onRetry,
  retryDisabled,
  details,
  times,
  when,
  speechId,
  speechText,
  onTrace,
}: {
  meta: AnswerMeta;
  copyText: string;
  at?: number;
  speechId: string; // this answer, for read aloud
  speechText: string;
  onTrace: () => void; // show this answer's Trace
  onRetry: () => void;
  retryDisabled: boolean;
  details: boolean; // Settings > Appearance > Answer details: tokens and timing
  times: boolean; // Settings > Privacy > Message times
  when: WhenPrefs; // Settings > Date & time
}) {
  const tokens = details ? tokenCount(meta) : null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span
        title={
          meta.reportedModel
            ? "Model name reported by the provider's own response"
            : "The provider didn't report a model name; this is the one requested"
        }
      >
        {meta.reportedModel ?? `${meta.model} (requested)`}
      </span>
      {tokens !== null && (
        <span title={`${num(meta.inputTokens ?? 0)} in / ${num(meta.outputTokens ?? 0)} out`}>
          {num(tokens)} tokens
        </span>
      )}
      {details && meta.loadSeconds !== null && meta.loadSeconds >= 0.5 && <span>loaded in {meta.loadSeconds}s</span>}
      {meta.route === "chat" && (
        <span title="Judged small talk or a question about DocuRAG, so no documents were searched">no search</span>
      )}
      {details && <span>{duration(meta.latencyMs)}</span>}
      <span className={`flex items-center gap-1 ${HOVER_REVEAL}`}>
        {times && <TimeAgo at={at} prefs={when} className="mr-1" />}
        <CopyButton text={copyText} label="Copy answer" />
        <ReadAloudButton id={speechId} text={speechText} />
        <button type="button" onClick={onTrace} aria-label="Show this answer's trace" title="Show this answer's trace" className={ICON_BUTTON}>
          <Icon name="activity" size={14} />
        </button>
        <RetryButton onClick={onRetry} disabled={retryDisabled} />
      </span>
    </div>
  );
}

function SwitchMarker({ meta }: { meta: AnswerMeta }) {
  return (
    <div className={`flex items-center gap-3 text-xs text-muted-foreground ${APPEAR}`}>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
      <span>
        Switched to {modelLabel(meta)} ({PROVIDER_LABEL[meta.provider] ?? meta.provider})
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
    </div>
  );
}

function MemoryMarker({ on }: { on: boolean }) {
  return (
    <div className={`flex items-center gap-3 text-xs text-muted-foreground ${APPEAR}`}>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
      <span>
        {on ? "Conversation memory turned on" : "Conversation memory turned off, questions are answered on their own"}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
    </div>
  );
}

function ModeMarker({ freeform }: { freeform: boolean }) {
  return (
    <div className={`flex items-center gap-3 text-xs text-muted-foreground ${APPEAR}`}>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
      <span>
        {freeform
          ? "Switched to Freeform: answers come from the model's own knowledge, not your files"
          : "Switched to Sourced: answers come only from your files, with citations"}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
    </div>
  );
}

function ScopeMarker({ scope }: { scope: ChatScope | null }) {
  return (
    <div className={`flex items-center gap-3 text-xs text-muted-foreground ${APPEAR}`}>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
      <span title={scope ? scope.documents.join(", ") : undefined}>
        {scope ? `Asking within ${scopeLabel(scope)}` : "Asking within all documents"}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-muted-foreground/20" />
    </div>
  );
}

// Under every Freeform answer, so it's never mistaken for a cited one.
function FreeformLabel() {
  return (
    <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-muted-foreground/10 px-2.5 py-1 text-xs font-semibold text-muted-foreground">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
      </svg>
      Freeform: the model&apos;s own knowledge, not your files
    </p>
  );
}

function shorten(text: string, max = 110) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// Claims whose cited passage shares few of their key words (see citation-check.ts).
function CitationWarnings({ checks }: { checks: CitationCheck[] }) {
  const weak = checks.filter((c) => !c.supported);
  if (weak.length === 0) return null;
  return (
    <div className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
      <p className="font-semibold">
        Citation check: {weak.length === 1 ? "1 claim" : `${weak.length} claims`} may not be supported by the cited
        passage{weak.length === 1 && weak[0].indexes.length === 1 ? "" : "s"}
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {weak.slice(0, 3).map((c) => (
          <li key={`${c.indexes.join("-")}-${c.sentence.slice(0, 24)}`}>
            {c.indexes.map((n) => `[${n}]`).join("")} &ldquo;{shorten(c.sentence)}&rdquo; ({c.found} of {c.total} key words
            found)
          </li>
        ))}
      </ul>
      {weak.length > 3 && <p className="mt-0.5">…and {weak.length - 3} more.</p>}
      <p className="mt-1 opacity-80">
        A quick word-overlap check, not proof: paraphrased claims can be flagged, and passing doesn&apos;t guarantee a
        claim is right.
      </p>
    </div>
  );
}

// Substantive statements with no citation: they may not come from the user's documents.
function UncitedNote({ statements }: { statements: string[] }) {
  if (statements.length === 0) return null;
  const n = statements.length;
  return (
    <details className="mt-2 rounded-lg bg-muted-foreground/10 px-3 py-2 text-xs text-muted-foreground">
      <summary>
        Citation check: {n === 1 ? "1 statement has" : `${n} statements have`} no citation and may not come from your
        documents
      </summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {statements.map((s) => (
          <li key={s.slice(0, 40)}>&ldquo;{shorten(s)}&rdquo;</li>
        ))}
      </ul>
    </details>
  );
}

// Lists [n] markers that point at no retrieved passage (the model made up a source number).
function UnknownCitations({ indexes }: { indexes: number[] }) {
  if (indexes.length === 0) return null;
  const list = indexes.map((n) => `[${n}]`).join(", ");
  return (
    <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
      Cites {list}, which {indexes.length === 1 ? "isn't" : "aren't"} among the retrieved passages.
    </p>
  );
}

type Editing = { chatId: string; turnId: string; text: string };

// A file attached in the composer, not added yet. If it's already in the library,
// `conflict` says how, and `choice` is what the person picked.
type Staged = { file: File; error?: string; conflict?: Conflict; choice?: ConflictChoice };
const uploadName = (s: Staged) => (s.choice === "copy" && s.conflict?.exists ? s.conflict.copyName : s.file.name);
const existingName = (s: Staged) => (s.conflict?.identical ? s.file.name : (s.conflict?.identicalTo[0] ?? s.file.name));
const READABLE = /\.(pdf|png|jpe?g|tiff?|webp|bmp|txt|md|markdown|html?|docx)$/i; // what the library accepts

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function ChatThread() {
  const {
    activeId,
    messages,
    loading,
    streamed,
    busy,
    agentic,
    setAgentic,
    freeform,
    prefs,
    inspectCitation,
    inspectAnswer,
    inspected,
    clearInspect,
    renderMarkdown,
    focus,
    send,
    stop,
    editQuestion,
    retry,
    switchVersion,
    pendingFiles,
    pendingFileStatus,
    addPendingFiles,
    removePendingFile,
  } = useChat();
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Grow the composer with its text, up to MAX_INPUT_HEIGHT, then scroll inside it.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_INPUT_HEIGHT ? "auto" : "hidden";
  }, [input]);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Files dropped or picked wait here, in this browser only, until you send: nothing
  // is stored or indexed before that, so a wrong file is simply removed.
  const [staging, setStaging] = useState<{ chat: string; items: Staged[] }>({ chat: "", items: [] });
  const staged = staging.chat === activeId ? staging.items : []; // another chat starts with none
  const setStaged = (items: Staged[]) => setStaging({ chat: activeId, items });
  const [onlyThese, setOnlyThese] = useState(true);
  const [adding, setAdding] = useState(false);
  const dragDepth = useRef(0); // enter/leave fire for every child; count to know when the drag really left
  const switches = modelSwitches(messages);
  const memoryChanges = memorySwitches(messages);
  const modeChanges = modeSwitches(messages);
  const scopeChanges = scopeSwitches(messages);
  const editTurn = editing?.chatId === activeId ? editing.turnId : null;

  // Keep the newest message in view.
  useEffect(() => {
    scrollWithin(endRef.current, "end");
  }, [messages.length, loading, activeId]);

  // Follow the answer as it's written, unless the reader has scrolled up.
  useEffect(() => {
    if (!streamed) return;
    if (nearBottom(endRef.current)) scrollWithin(endRef.current, "end");
  }, [streamed]);

  // Scroll to a search hit (runs after the effect above, so it wins).
  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`${focus.role === "question" ? "q" : "a"}-${focus.versionId}`);
    scrollWithin(el, "center");
  }, [focus]);

  // Click a question or an answer to see its Trace. Clicks on links, buttons, and
  // citations do their own thing, and selecting text doesn't count as a click.
  // Clicking the one already shown, or empty space in the chat, goes back to the latest answer.
  function openTrace(e: React.MouseEvent, versionId: string) {
    const target = e.target as Element;
    if (target.closest("a, button, input, textarea, select, summary, label, [role=button]")) return;
    if (window.getSelection()?.toString().trim()) return;
    e.stopPropagation();
    if (inspected?.versionId === versionId) clearInspect();
    else inspectAnswer(versionId);
  }
  function backToLatest(e: React.MouseEvent) {
    if (!inspected) return;
    const target = e.target as Element;
    if (target.closest('[id^="q-"], [id^="a-"], a, button, input, textarea, select, summary, label, [role=button], [role=dialog]')) return;
    if (window.getSelection()?.toString().trim()) return;
    clearInspect();
  }
  // The answer whose details the Activity panel shows (after a click), marked by a line at its side.
  const shownInRail = (versionId: string) =>
    inspected?.versionId === versionId ? "shadow-[inset_3px_0_0_0_var(--color-accent)] pl-3" : "";

  const glow = (role: "question" | "answer", versionId: string) =>
    focus?.versionId === versionId && focus.role === role ? "ring-2 ring-accent/60" : "ring-0 ring-transparent";

  function submit() {
    if (busy || adding) return;
    const text = input.trim();
    if (staged.length === 0) {
      if (!text) return;
      const scoped = onlyThese && pendingFiles.length > 0 && !freeform;
      void send(input, scoped ? { scope: { collection: null, documents: pendingFiles } } : {});
      setInput("");
      return;
    }
    void addStaged(text);
  }

  // Sending with attached files: add them to the library (removing metadata first
  // if Settings says so), then ask. Files that can't be added stay attached, with
  // the reason, and the question waits.
  async function addStaged(text: string) {
    if (undecided.length) {
      setUploadNote(`Choose what to do with ${undecided.length === 1 ? "the file" : "the files"} already in your library first.`);
      return;
    }
    const list = staged;
    const reuse = list.filter((s) => s.choice === "existing"); // already there: nothing to send
    const send_ = list.filter((s) => s.choice !== "existing");
    const strip = prefs.stripMetadata;
    setAdding(true);
    setUploadNote(send_.length ? `${strip ? "Removing metadata, then adding" : "Adding"} ${send_.length} file${send_.length === 1 ? "" : "s"} to your library...` : null);
    try {
      const upload = send_.map((s) => (uploadName(s) === s.file.name ? s.file : new File([s.file], uploadName(s), { type: s.file.type })));
      const results = upload.length ? (await uploadPdfs(upload, { stripMetadata: strip })).results : [];
      const reused = reuse.map(existingName);
      for (const name of reused) results.push({ name, status: "indexed", existing: "same" });
      const indexed = results.filter((r) => r.status === "indexed").map((r) => r.name);
      const failed = results.filter((r) => r.status !== "indexed");
      const removed = results.filter((r) => r.metadata).map((r) => `${r.name}: ${r.metadata!.summary}`);
      const status = Object.fromEntries(results.filter((r) => r.existing).map((r) => [r.name, r.existing!]));
      if (failed.length > 0) {
        setStaged(list.filter((s) => failed.some((f) => f.name === uploadName(s))).map((s) => ({ ...s, error: failed.find((f) => f.name === uploadName(s))?.reason ?? "couldn't be added" })));
        if (indexed.length) addPendingFiles(indexed, status);
        setUploadNote([...removed, `${failed.length === 1 ? "A file" : `${failed.length} files`} couldn't be added, so nothing was asked yet. Remove it or fix it, then send again.`].join(" "));
        return;
      }
      setStaged([]);
      setUploadNote(removed.length ? removed.join(" ") : null);
      if (!text) {
        addPendingFiles(indexed, status); // added with no question: they wait for the next one
        return;
      }
      const all = [...new Set([...pendingFiles, ...indexed])];
      void send(text, { files: indexed, fileStatus: status, ...(onlyThese && !freeform ? { scope: { collection: null, documents: all } } : {}) });
      setInput("");
    } catch (e) {
      setUploadNote(e instanceof Error ? e.message : "The files couldn't be added.");
    } finally {
      setAdding(false);
    }
  }

  function stage(list: File[]) {
    if (list.length === 0) return;
    const ok = list.filter((f) => READABLE.test(f.name));
    const skipped = list.filter((f) => !READABLE.test(f.name)).map((f) => f.name);
    setStaged([...staged.filter((s) => !ok.some((f) => f.name === s.file.name)), ...ok.map((file) => ({ file }))]);
    setUploadNote(skipped.length ? `Not attached (DocuRAG can't read these kinds of files): ${skipped.join(", ")}` : null);
    inputRef.current?.focus();
    // Already in the library? Then ask what to do before anything is sent.
    const chat = activeId;
    checkDocuments(ok)
      .then((found) =>
        setStaging((st) =>
          st.chat !== chat ? st : { ...st, items: st.items.map((it) => (found.has(it.file.name) && !it.conflict ? { ...it, conflict: found.get(it.file.name) } : it)) }
        )
      )
      .catch(() => {}); // can't check: the upload will still replace a file of the same name, as before
  }

  const undecided = staged.filter((s) => s.conflict && !s.choice);
  function choose(s: Staged, choice: ConflictChoice) {
    setStaged(staged.map((x) => (x === s ? { ...x, choice } : x)));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && loading) {
      e.preventDefault();
      stop();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  function onDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  }

  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    stage([...e.dataTransfer.files]);
  }

  function saveEdit() {
    if (!editing || editing.chatId !== activeId || !editing.text.trim() || busy) return;
    void editQuestion(editing.turnId, editing.text);
    setEditing(null);
  }

  const body = (content: string) =>
    renderMarkdown ? <Markdown>{content}</Markdown> : <p className="whitespace-pre-wrap">{content}</p>;
  // Answers: [n] markers that match a retrieved passage open it in the Citations tab.
  const answerBody = (content: string, versionId: string, citable: Set<number>) => {
    const onCite = (n: number) => inspectCitation(versionId, n);
    return renderMarkdown ? (
      <Markdown onCite={onCite} citable={citable}>
        {content}
      </Markdown>
    ) : (
      <p className="whitespace-pre-wrap">{withCitations(content, citable, onCite)}</p>
    );
  };

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col gap-5"
      onDragEnter={onDragEnter}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div onClick={backToLatest} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
        {messages.length === 0 && !loading && (
          <div className={`flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground ${APPEAR}`}>
            <p className="text-base font-semibold text-foreground">
              {freeform ? "Ask anything (Freeform)" : "Ask anything about your documents"}
            </p>
            <p>
              {freeform
                ? "Answers come from the model's own knowledge, not your files, so they have no citations."
                : "Every answer cites the exact passages it came from."}
            </p>
          </div>
        )}

        {messages.map((m, i) => (
          <Fragment key={`${m.role === "user" ? "q" : "a"}-${m.versionId}`}>
            {switches.has(i) && <SwitchMarker meta={switches.get(i)!} />}
            {memoryChanges.has(i) && <MemoryMarker on={memoryChanges.get(i)!} />}
            {modeChanges.has(i) && <ModeMarker freeform={modeChanges.get(i)!} />}
            {scopeChanges.has(i) && (i > 0 || scopeChanges.get(i)) && <ScopeMarker scope={scopeChanges.get(i)!} />}

            {m.role === "user" && editTurn === m.turnId && editing ? (
              <div className={`flex w-full max-w-[65%] flex-col gap-2 self-end ${APPEAR}`}>
                <label htmlFor={`edit-${m.turnId}`} className="sr-only">
                  Edit question
                </label>
                <textarea
                  id={`edit-${m.turnId}`}
                  rows={3}
                  value={editing.text}
                  onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      saveEdit();
                    }
                    if (e.key === "Escape") setEditing(null);
                  }}
                  className="glass resize-none rounded-2xl px-4 py-3 text-sm"
                />
                <div className="flex items-center justify-end gap-2">
                  <span className="mr-auto text-xs text-muted-foreground">
                    Saved as a new version; the current one stays a click away
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="rounded-lg px-3 py-1.5 text-sm font-semibold text-muted-foreground transition-colors duration-200 hover:text-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveEdit}
                    disabled={busy || !editing.text.trim()}
                    className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-on-accent transition active:scale-95 disabled:opacity-50"
                  >
                    Send
                  </button>
                </div>
              </div>
            ) : m.role === "user" ? (
              <div id={`q-${m.versionId}`} className={`group flex max-w-[65%] flex-col items-end gap-1 self-end ${APPEAR}`}>
                <div
                  onClick={(e) => openTrace(e, m.versionId)}
                  className={`rounded-[1.75rem] border border-accent/30 bg-accent/15 px-4 py-3.5 text-sm transition-shadow duration-300 ${glow("question", m.versionId)}`}
                >
                  <Collapsible max={168}>{body(m.content)}</Collapsible>
                </div>
                {m.files && <FileChips files={m.files} status={m.fileStatus} />}
                <div className="flex items-center gap-1">
                  {m.versions > 1 && (
                    <div className="flex items-center text-xs text-muted-foreground">
                      <button
                        type="button"
                        aria-label="Previous version"
                        title="Previous version"
                        disabled={m.version === 1}
                        onClick={() => switchVersion(m.turnId, -1)}
                        className={ICON_BUTTON}
                      >
                        <Chevron dir="left" />
                      </button>
                      <span aria-live="polite" className="tabular-nums">
                        {m.version}/{m.versions}
                      </span>
                      <button
                        type="button"
                        aria-label="Next version"
                        title="Next version"
                        disabled={m.version === m.versions}
                        onClick={() => switchVersion(m.turnId, 1)}
                        className={ICON_BUTTON}
                      >
                        <Chevron dir="right" />
                      </button>
                    </div>
                  )}
                  <span className={`flex items-center gap-1 ${HOVER_REVEAL}`}>
                    {prefs.showMessageTimes && <TimeAgo at={m.at} prefs={prefs} className="mr-1" />}
                    <CopyButton text={questionCopy(m.content, m.at, prefs)} label="Copy question" />
                    <button
                      type="button"
                      aria-label="Edit question"
                      title="Edit question"
                      disabled={busy}
                      onClick={() => setEditing({ chatId: activeId, turnId: m.turnId, text: m.content })}
                      className={ICON_BUTTON}
                    >
                      <PencilIcon />
                    </button>
                  </span>
                </div>
              </div>
            ) : m.role === "error" ? (
              <div className={`flex max-w-[72%] items-center gap-2 self-start px-1 text-sm text-red-500 ${APPEAR}`}>
                <span>{m.content}</span>
                <RetryButton onClick={() => void retry(m.turnId)} disabled={busy} />
              </div>
            ) : (
              <div
                id={`a-${m.versionId}`}
                onClick={(e) => openTrace(e, m.versionId)}
                className={`group max-w-[72%] self-start rounded-2xl px-1 text-sm leading-relaxed transition-shadow duration-300 ${glow("answer", m.versionId)} ${shownInRail(m.versionId)} ${APPEAR}`}
              >
                <Collapsible max={420}>{answerBody(m.content, m.versionId, new Set(m.citations.map((c) => c.index)))}</Collapsible>
                {m.citations.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {m.citations.map((c) => (
                      <button
                        key={c.index}
                        type="button"
                        onClick={() => inspectCitation(m.versionId, c.index)}
                        title="Show this passage"
                        className="rounded-full bg-accent/15 px-2.5 py-1 text-left text-xs font-semibold text-accent transition-colors hover:bg-accent/25"
                      >
                        [{c.index}] {c.label}
                      </button>
                    ))}
                  </div>
                )}
                {m.meta.freeform && <FreeformLabel />}
                <UnknownCitations indexes={m.unknownCitations} />
                {prefs.showCitationNotes && <CitationWarnings checks={m.citationCheck ?? []} />}
                {prefs.showUncitedNotes && <UncitedNote statements={m.uncited ?? []} />}
                <AnswerFooter
                  meta={m.meta}
                  copyText={answerCopy(
                    {
                      content: m.content,
                      citations: m.citations,
                      meta: m.meta,
                      within: messages[i - 1]?.role === "user" ? (messages[i - 1] as { scope?: ChatScope | null }).scope : null,
                      uncited: m.uncited,
                      at: m.at,
                    },
                    prefs
                  )}
                  at={m.at}
                  onRetry={() => void retry(m.turnId)}
                  speechId={m.versionId}
                  speechText={m.content}
                  onTrace={() => (inspected?.versionId === m.versionId ? clearInspect() : inspectAnswer(m.versionId))}
                  retryDisabled={busy}
                  details={prefs.showDetails}
                  times={prefs.showMessageTimes}
                  when={prefs}
                />
              </div>
            )}
          </Fragment>
        ))}

        {loading && (
          <div className={`w-full max-w-[72%] self-start ${APPEAR}`}>
            <LiveProgress />
            {streamed && (
              <div aria-live="polite" className="mt-3 px-1 text-sm leading-relaxed">
                {body(`${streamed}${CARET}`)}
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {uploadNote && (
        <p role="status" className={`px-1 text-xs text-muted-foreground ${APPEAR}`}>
          {adding ? <span className="animate-pulse motion-reduce:animate-none">{uploadNote}</span> : uploadNote}
        </p>
      )}
      {(staged.length > 0 || pendingFiles.length > 0) && (
        <div className="flex flex-col gap-1.5 px-1">
          {staged.length > 0 && (
            <ul aria-label="Attached files, not added yet" className="flex flex-wrap gap-1.5">
              {staged.map((s) => (
                <li
                  key={s.file.name}
                  title={s.error ?? "Added to your library when you send"}
                  className={`flex max-w-full items-center gap-1.5 rounded-lg border border-dashed px-2 py-1 text-xs ${
                    s.error ? "border-red-500/50 text-red-500" : s.conflict && !s.choice ? "border-amber-500/60" : "border-muted-foreground/40"
                  }`}
                >
                  <Icon name="file" size={12} />
                  <span className="truncate">{s.file.name}</span>
                  <span className="flex-shrink-0 text-muted-foreground">
                    {s.error
                      ? s.error
                      : s.choice === "existing"
                        ? "· using the one in your library"
                        : s.choice === "replace"
                          ? "· will replace it"
                          : s.choice === "copy"
                            ? s.conflict?.exists
                              ? `· as ${s.conflict.copyName}`
                              : "· adding anyway"
                            : formatSize(s.file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStaged(staged.filter((x) => x !== s))}
                    aria-label={`Remove ${s.file.name}`}
                    title="Remove"
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {undecided.map((s) => (
            <div key={`ask-${s.file.name}`} role="group" aria-label={`${s.file.name} is already in your library`} className="flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs">
              <span className="mr-1">
                <span className="font-semibold">{s.file.name}</span> {describeConflict(s.conflict!)}.
              </span>
              {(s.conflict!.identical || s.conflict!.identicalTo.length > 0) && (
                <button type="button" onClick={() => choose(s, "existing")} className="rounded-md bg-accent px-2 py-1 font-semibold text-on-accent">
                  Use the one in your library
                </button>
              )}
              {s.conflict!.exists && (
                <button type="button" onClick={() => choose(s, "replace")} className="rounded-md border border-muted-foreground/30 px-2 py-1 font-semibold hover:bg-muted-foreground/10">
                  Replace it
                </button>
              )}
              <button type="button" onClick={() => choose(s, "copy")} className="rounded-md border border-muted-foreground/30 px-2 py-1 font-semibold hover:bg-muted-foreground/10">
                {s.conflict!.exists ? `Keep both (as ${s.conflict!.copyName})` : "Add it anyway"}
              </button>
            </div>
          ))}
          {pendingFiles.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="flex-shrink-0 text-xs text-muted-foreground">Added:</span>
              <FileChips files={pendingFiles} status={pendingFileStatus} onRemove={removePendingFile} align="start" label="Files added for the next question" />
            </div>
          )}
          {!freeform && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={onlyThese} onChange={(e) => setOnlyThese(e.target.checked)} className="h-3.5 w-3.5 accent-accent" />
              Answer the next question from these files only
            </label>
          )}
        </div>
      )}
      <form onSubmit={handleSubmit} className="glass flex items-end gap-2 rounded-2xl p-2.5 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-accent">
        <input
          ref={fileRef}
          type="file"
          accept={DOCUMENT_ACCEPT}
          multiple
          aria-label="Choose files to attach"
          className="hidden"
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            e.target.value = "";
            stage(list);
          }}
        />
        <button
          type="button"
          aria-label="Attach files"
          title="Attach files (they're added to your library when you send)"
          disabled={adding}
          onClick={() => fileRef.current?.click()}
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:text-accent active:scale-95 disabled:opacity-50"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 5v14M5 12h14" strokeLinecap="round" />
          </svg>
        </button>
        <ScopePicker />
        <label htmlFor="q" className="sr-only">
          Ask a question
        </label>
        <textarea
          ref={inputRef}
          id="q"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={freeform ? "Ask anything (Freeform: answers use the model's own knowledge)..." : "Ask anything about your documents..."}
          className="max-h-60 min-h-[2.75rem] flex-1 resize-none self-center bg-transparent px-1 py-3 text-sm leading-5 outline-none"
        />
        {agentic && !freeform && (
          <button
            type="button"
            onClick={() => setAgentic(false)}
            aria-label="Agentic mode is on. Turn it off"
            title="Agentic mode is on (also in Controls). Click to turn it off."
            className={`mb-2.5 flex flex-shrink-0 items-center gap-1 rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent transition-colors duration-200 hover:bg-accent/25 ${APPEAR}`}
          >
            Agentic
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {loading ? (
          <button
            type="button"
            onClick={stop}
            aria-label="Stop answering"
            title="Stop (Esc)"
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent transition active:scale-95"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="5" y="5" width="14" height="14" rx="2.5" />
            </svg>
          </button>
        ) : (
          <button
            type="submit"
            disabled={busy || adding || undecided.length > 0 || (!input.trim() && staged.length === 0)}
            aria-label={input.trim() || staged.length === 0 ? "Send" : "Add the attached files"}
            title={undecided.length ? "First choose what to do with files already in your library" : input.trim() ? "Send (Enter)" : staged.length ? "Add the attached files to your library (Enter)" : "Type a message to send"}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent transition active:scale-95 disabled:bg-muted-foreground/15 disabled:text-muted-foreground disabled:active:scale-100"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </form>

      {dragging && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 backdrop-blur-sm ${APPEAR}`}
        >
          <p className="rounded-xl bg-background/80 px-4 py-2 text-sm font-semibold text-accent">
            Drop PDFs, images, text, web pages, or Word files to attach them. Nothing is added until you send.
          </p>
        </div>
      )}
    </div>
  );
}
