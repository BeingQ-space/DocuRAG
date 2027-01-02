"use client";

import { duration, num } from "./locale";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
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
} from "./chat-context";
import { TerminalProgress } from "./live-progress";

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

// One console line with the provider-reported model, tokens, load time, and speed.
function metaLine(meta: AnswerMeta, details: boolean): string {
  const parts = [meta.reportedModel ?? `${meta.model} (requested)`];
  if (details && (meta.inputTokens !== null || meta.outputTokens !== null)) {
    parts.push(`${num((meta.inputTokens ?? 0) + (meta.outputTokens ?? 0))} tokens`);
  }
  if (details && meta.loadSeconds !== null && meta.loadSeconds >= 0.5) parts.push(`loaded in ${meta.loadSeconds}s`);
  if (meta.route === "chat") parts.push("no search");
  if (meta.freeform) parts.push("freeform, not from your files");
  if (details) parts.push(duration(meta.latencyMs));
  return `# ${parts.join(" · ")}`;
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
  const { activeId, messages, loading, streamed, busy, focus, send, stop, prefs, scope, freeform } = useChat();
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const switches = modelSwitches(messages);
  const memoryChanges = memorySwitches(messages);
  const modeChanges = modeSwitches(messages);
  const scopeChanges = scopeSwitches(messages);

  // Keep the newest line in view.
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
    scrollWithin(document.getElementById(`${focus.role === "question" ? "q" : "a"}-${focus.versionId}`), "center");
  }, [focus]);

  const glow = (role: "question" | "answer", versionId: string) =>
    focus?.versionId === versionId && focus.role === role ? "bg-accent/15" : "";

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const q = parseCommand(input);
    if (!q || busy) return;
    void send(q);
    setInput("");
  }

  return (
    <>
      <div className="glass flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto rounded-2xl p-5 font-mono text-sm leading-7">
        {messages.length === 0 && (
          <div className="text-muted-foreground">No questions yet. Try: ask &quot;What does HIPAA cover?&quot;</div>
        )}

        {messages.map((m, i) => (
          <Fragment key={`${m.role === "user" ? "q" : "a"}-${m.versionId}`}>
            {switches.has(i) && (
              <div className="text-accent">
                # switched to {modelLabel(switches.get(i)!)} (
                {PROVIDER_LABEL[switches.get(i)!.provider] ?? switches.get(i)!.provider})
              </div>
            )}
            {memoryChanges.has(i) && (
              <div className="text-accent"># memory turned {memoryChanges.get(i) ? "on" : "off"}</div>
            )}
            {modeChanges.has(i) && (
              <div className="text-accent">
                # switched to {modeChanges.get(i) ? "Freeform (the model's own knowledge)" : "Sourced (cited answers from your files)"}
              </div>
            )}
            {scopeChanges.has(i) && (i > 0 || scopeChanges.get(i)) && (
              <div className="text-accent"># asking within {scopeChanges.get(i) ? scopeLabel(scopeChanges.get(i)!) : "all documents"}</div>
            )}
            {m.role === "user" && m.files && (
              <div className="text-muted-foreground"># added {m.files.join(", ")}</div>
            )}
            {m.role === "user" ? (
              <div id={`q-${m.versionId}`} className={`whitespace-pre-wrap rounded transition-colors duration-300 ${glow("question", m.versionId)}`}>
                <Prompt />
                ask &quot;{m.content}&quot;
                {m.versions > 1 && (
                  <span className="text-muted-foreground">
                    {"  "}# version {m.version}/{m.versions} (switch in Chat view)
                  </span>
                )}
              </div>
            ) : m.role === "error" ? (
              <div className="text-red-500">error: {m.content}</div>
            ) : (
              <div id={`a-${m.versionId}`} className={`mb-3 rounded transition-colors duration-300 ${glow("answer", m.versionId)}`}>
                <div className="whitespace-pre-wrap">{withMarkers(m.content)}</div>
                {m.citations.map((c) => (
                  <div key={c.index} className="text-muted-foreground">
                    [{c.index}] {c.label}
                  </div>
                ))}
                {m.unknownCitations.length > 0 && (
                  <div className="text-amber-600 dark:text-amber-400">
                    # warning: cites {m.unknownCitations.map((n) => `[${n}]`).join(", ")}, not among the retrieved passages
                  </div>
                )}
                {prefs.showCitationNotes && (m.citationCheck ?? [])
                  .filter((c) => !c.supported)
                  .map((c) => (
                    <div key={`${c.indexes.join("-")}-${c.sentence.slice(0, 24)}`} className="text-amber-600 dark:text-amber-400">
                      # check: {c.indexes.map((n) => `[${n}]`).join("")} may not support &quot;{c.sentence.slice(0, 80)}
                      {c.sentence.length > 80 ? "…" : ""}&quot; ({c.found}/{c.total} key words)
                    </div>
                  ))}
                {prefs.showUncitedNotes && (m.uncited?.length ?? 0) > 0 && (
                  <div className="text-muted-foreground">
                    # check: {m.uncited!.length} statement{m.uncited!.length === 1 ? " has" : "s have"} no citation
                  </div>
                )}
                <div className="text-muted-foreground">{metaLine(m.meta, prefs.showDetails)}</div>
              </div>
            )}
          </Fragment>
        ))}

        {scope && !freeform && !loading && (
          <div className="text-muted-foreground"># next question asks within {scopeLabel(scope)}: {scope.documents.join(", ")}</div>
        )}
        {loading && <TerminalProgress />}
        {loading && streamed && (
          <div aria-live="polite" className="whitespace-pre-wrap">
            {streamed}
          </div>
        )}

        <div>
          <Prompt />
          <span
            aria-hidden="true"
            className="inline-block h-4 w-2 animate-pulse bg-accent align-text-bottom motion-reduce:animate-none"
          />
        </div>
        <div ref={endRef} />
      </div>

      <form onSubmit={handleSubmit} className="glass flex gap-3 rounded-2xl p-3 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent">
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
        {loading ? (
          <button
            type="button"
            onClick={stop}
            aria-label="Stop answering"
            className="rounded-lg bg-accent px-5 py-2 font-mono text-sm font-bold text-on-accent"
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-accent px-5 py-2 font-mono text-sm font-bold text-on-accent disabled:opacity-50"
          >
            Run
          </button>
        )}
      </form>
    </>
  );
}
