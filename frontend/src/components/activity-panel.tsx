"use client";

import { useState } from "react";
import { PROVIDER_LABEL, useChat, type AskResult, type TraceStep } from "./chat-context";

const TABS = ["Trace", "Citations", "Backend", "Controls"] as const;
type Tab = (typeof TABS)[number];

export function ActivityPanel() {
  const [tab, setTab] = useState<Tab>("Trace");
  const { lastResult, railCollapsed: collapsed, setRailCollapsed } = useChat();
  const fade = `transition-opacity duration-200 motion-reduce:transition-none ${
    collapsed ? "pointer-events-none opacity-0" : "opacity-100"
  }`;

  return (
    <aside
      aria-label="Agent activity"
      className={`flex min-h-0 flex-col overflow-hidden transition-[width] duration-300 ease-out motion-reduce:transition-none max-[680px]:hidden ${
        collapsed ? "w-16" : "w-[300px]"
      }`}
    >
      {/* Fixed-width contents: the panel's width animates and clips them. */}
      <div className="flex min-h-0 w-[300px] flex-1 flex-col gap-5 overflow-y-auto p-5">
        <div className="-ml-2.5 flex items-start gap-3">
          <button
            type="button"
            aria-label={collapsed ? "Expand panel" : "Collapse panel"}
            aria-expanded={!collapsed}
            onClick={() => setRailCollapsed(!collapsed)}
            className="glass flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition active:scale-95"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
              className={`transition-transform duration-300 motion-reduce:transition-none ${collapsed ? "rotate-180" : ""}`}
            >
              <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div role="tablist" aria-label="Activity view" inert={collapsed} className={`flex flex-wrap gap-3 pt-2.5 ${fade}`}>
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`border-b-2 pb-1.5 text-sm transition-colors duration-200 ${
                  tab === t ? "border-accent font-bold text-accent" : "border-transparent font-semibold text-muted-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div inert={collapsed} className={fade}>
          {tab === "Trace" && <TraceTab result={lastResult} />}
          {tab === "Citations" && <CitationsTab result={lastResult} />}
          {tab === "Backend" && <BackendTab result={lastResult} />}
          {tab === "Controls" && <ControlsTab />}
        </div>
      </div>
    </aside>
  );
}

function Empty() {
  return <p className="text-sm text-muted-foreground">Ask a question to see how it was answered.</p>;
}

function describeStep(t: TraceStep): string {
  if (t.type === "tool_call" && t.tool === "search_documents") {
    return `Searched for "${t.query ?? ""}" (${t.k ?? "?"} passages)`;
  }
  if (t.type === "tool_call") return `Called ${t.tool ?? "a tool"}`;
  if (t.type === "final_answer") return "Wrote the answer";
  if (t.type === "max_iterations_reached") return "Hit the step limit before answering";
  return t.type;
}

// The routing planner's raw reply, so every routing decision can be checked.
function PlannerReply({ text }: { text?: string | null }) {
  if (!text) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Planner&apos;s reply: <code className="break-all rounded bg-muted-foreground/15 px-1 py-0.5 font-mono">{text}</code>
    </p>
  );
}

function TraceTab({ result }: { result: AskResult | null }) {
  if (!result) return <Empty />;
  if (result.meta.route === "chat") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          No search: the planner judged this small talk or a question about DocuRAG, so it answered from the
          conversation without looking at your documents.
        </p>
        <PlannerReply text={result.plannerReply} />
      </div>
    );
  }
  if (result.trace.length === 0) {
    return (
      <div className="flex flex-col gap-3 text-sm text-muted-foreground">
        {result.searchQuery && (
          <p>
            Follow-up rewritten for search, using {result.historyTurns} earlier turn
            {result.historyTurns === 1 ? "" : "s"}:{" "}
            <span className="font-semibold text-foreground">&ldquo;{result.searchQuery}&rdquo;</span>
          </p>
        )}
        <p>
          Single-pass mode: one search for {result.passages.length} passages, then the answer. Turn on
          Agentic to see each decision the model makes.
        </p>
        <PlannerReply text={result.plannerReply} />
      </div>
    );
  }
  return (
    <ol className="flex flex-col gap-3.5 text-sm">
      {result.trace.map((t, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[0.7rem] font-bold text-white dark:text-[#0B1220]">
            {i + 1}
          </span>
          {describeStep(t)}
        </li>
      ))}
    </ol>
  );
}

function CitationsTab({ result }: { result: AskResult | null }) {
  if (!result) return <Empty />;
  if (result.passages.length === 0) {
    return <p className="text-sm text-muted-foreground">No passages were retrieved.</p>;
  }
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {result.passages.map((p) => (
        <li key={p.index} className="glass rounded-lg px-3 py-2">
          <details>
            <summary className="cursor-pointer">
              <span className="font-semibold">[{p.index}]</span> {p.source}, p.{p.page}
              {result.cited.includes(p.index) &&
                (weakOnly(result, p.index) ? (
                  <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                    cited, weak support
                  </span>
                ) : (
                  <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
                    cited
                  </span>
                ))}
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{p.text}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

// True when every checked sentence citing this passage failed the citation check.
function weakOnly(result: AskResult, index: number): boolean {
  const checks = (result.citationCheck ?? []).filter((c) => c.indexes.includes(index));
  return checks.length > 0 && checks.every((c) => !c.supported);
}

function BackendTab({ result }: { result: AskResult | null }) {
  if (!result) return <Empty />;
  const m = result.meta;
  const searches =
    result.mode === "agentic" ? result.trace.filter((t) => t.type === "tool_call").length : 1;
  const load =
    m.provider !== "ollama"
      ? "n/a (cloud model)"
      : m.loadSeconds === null
        ? "not reported"
        : m.loadSeconds >= 0.5
          ? `${m.loadSeconds}s (loaded fresh)`
          : "already in memory";
  const tokens =
    m.inputTokens === null && m.outputTokens === null
      ? "not reported"
      : `${(m.inputTokens ?? 0).toLocaleString()} / ${(m.outputTokens ?? 0).toLocaleString()}`;
  const rows: [string, string][] = [
    ["Provider", PROVIDER_LABEL[m.provider] ?? m.provider],
    ["Model requested", m.model],
    ["Model reported", m.reportedModel ?? "not reported"],
    ["Model load", load],
    ["Tokens in / out", tokens],
    ["Mode", result.mode === "agentic" ? "Agentic" : "Single-pass"],
    [
      "Route",
      result.meta.route === "chat" ? "No search (small talk)" : result.meta.route === "search" ? "Searched" : "–",
    ],
    [
      "Memory",
      result.historyTurns === 0
        ? "none sent"
        : `${result.historyTurns} earlier turn${result.historyTurns === 1 ? "" : "s"}`,
    ],
    ["Searches", String(searches)],
    ["Passages retrieved", String(result.passages.length)],
    ["Passages cited", String(result.cited.length)],
    ["Round trip", `${(m.latencyMs / 1000).toFixed(1)}s`],
  ];
  return (
    <div className="flex flex-col gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{k}</span>
          <span className="break-all text-right font-semibold">{v}</span>
        </div>
      ))}
      <p className="mt-2 text-xs text-muted-foreground">
        &quot;Reported&quot; values come from the provider&apos;s own response, not from the request. Round
        trip is measured in your browser, from send to answer.
      </p>
    </div>
  );
}

function clampTopK(value: string): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 5;
}

function ControlsTab() {
  const { topK, setTopK, renderMarkdown, setRenderMarkdown, memory, setMemory, smallTalk, setSmallTalk } = useChat();
  const seg = "rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors duration-200";
  const on = "bg-accent text-white dark:text-[#0B1220]";

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Conversation memory</span>
        <div role="group" aria-label="Conversation memory" className="glass inline-flex w-fit rounded-xl p-0.5">
          <button
            type="button"
            aria-pressed={memory}
            onClick={() => setMemory(true)}
            className={`${seg} ${memory ? on : "text-muted-foreground"}`}
          >
            On
          </button>
          <button
            type="button"
            aria-pressed={!memory}
            onClick={() => setMemory(false)}
            className={`${seg} ${!memory ? on : "text-muted-foreground"}`}
          >
            Off
          </button>
        </div>
        <span className="text-xs text-muted-foreground">
          Sends up to 6 earlier turns of the branch you&apos;re viewing, so follow-ups like &ldquo;turn that
          into bullets&rdquo; work.
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Skip search for small talk</span>
        <div role="group" aria-label="Skip search for small talk" className="glass inline-flex w-fit rounded-xl p-0.5">
          <button
            type="button"
            aria-pressed={smallTalk}
            onClick={() => setSmallTalk(true)}
            className={`${seg} ${smallTalk ? on : "text-muted-foreground"}`}
          >
            On
          </button>
          <button
            type="button"
            aria-pressed={!smallTalk}
            onClick={() => setSmallTalk(false)}
            className={`${seg} ${!smallTalk ? on : "text-muted-foreground"}`}
          >
            Off
          </button>
        </div>
        <span className="text-xs text-muted-foreground">
          A quick extra model call decides whether a message needs your documents, so greetings and questions about
          DocuRAG get a straight answer. Single-pass only; agentic mode decides on its own.
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Answer formatting</span>
        <div role="group" aria-label="Answer formatting" className="glass inline-flex w-fit rounded-xl p-0.5">
          <button
            type="button"
            aria-pressed={renderMarkdown}
            onClick={() => setRenderMarkdown(true)}
            className={`${seg} ${renderMarkdown ? on : "text-muted-foreground"}`}
          >
            Markdown
          </button>
          <button
            type="button"
            aria-pressed={!renderMarkdown}
            onClick={() => setRenderMarkdown(false)}
            className={`${seg} ${!renderMarkdown ? on : "text-muted-foreground"}`}
          >
            Plain text
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Passages per search</span>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={topK}
            onChange={(e) => setTopK(clampTopK(e.target.value))}
            className="flex-1"
          />
          <input
            type="number"
            min={1}
            max={10}
            step={1}
            value={topK}
            onChange={(e) => setTopK(clampTopK(e.target.value))}
            aria-label="Passages per search, exact value"
            className="glass w-16 rounded-lg px-2 py-1 text-right"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5 opacity-60">
        <span className="text-muted-foreground">Temperature (not connected yet)</span>
        <div className="flex items-center gap-3">
          <input type="range" min={0} max={1} step={0.1} defaultValue={0.3} disabled className="flex-1" />
          <input
            type="number"
            min={0}
            max={1}
            step={0.1}
            defaultValue={0.3}
            disabled
            aria-label="Temperature, exact value"
            className="glass w-16 rounded-lg px-2 py-1 text-right"
          />
        </div>
      </div>

      <label className="flex flex-col gap-1.5 opacity-60">
        <span className="text-muted-foreground">Response style (not connected yet)</span>
        <select disabled className="glass w-full rounded-lg px-3 py-2">
          <option>Concise</option>
          <option>Detailed</option>
        </select>
      </label>
    </div>
  );
}
