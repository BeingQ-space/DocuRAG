"use client";

import { useState } from "react";
import { useChat, type AskResult, type TraceStep } from "./chat-context";

const TABS = ["Trace", "Citations", "Backend", "Controls"] as const;
type Tab = (typeof TABS)[number];

export function ActivityPanel() {
  const [tab, setTab] = useState<Tab>("Trace");
  const [collapsed, setCollapsed] = useState(false);
  const { lastResult } = useChat();

  if (collapsed) {
    return (
      <aside aria-label="Agent activity" className="flex w-16 flex-col items-center py-5 max-[680px]:hidden">
        <button
          type="button"
          aria-label="Expand panel"
          onClick={() => setCollapsed(false)}
          className="glass flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </aside>
    );
  }

  return (
    <aside aria-label="Agent activity" className="flex w-[300px] flex-col gap-5 p-5 max-[680px]:hidden">
      <div className="flex items-start justify-between gap-2">
        <div role="tablist" aria-label="Activity view" className="flex flex-wrap gap-3">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`border-b-2 pb-1.5 text-sm ${
                tab === t ? "border-accent font-bold text-accent" : "border-transparent font-semibold text-muted-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Collapse panel"
          onClick={() => setCollapsed(true)}
          className="glass flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {tab === "Trace" && <TraceTab result={lastResult} />}
      {tab === "Citations" && <CitationsTab result={lastResult} />}
      {tab === "Backend" && <BackendTab result={lastResult} />}
      {tab === "Controls" && <ControlsTab />}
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

function TraceTab({ result }: { result: AskResult | null }) {
  if (!result) return <Empty />;
  if (result.trace.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Single-pass mode: one search for {result.passages.length} passages, then the answer. Turn on
        Agentic to see each decision the model makes.
      </p>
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
              {result.cited.includes(p.index) && (
                <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
                  cited
                </span>
              )}
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{p.text}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

function BackendTab({ result }: { result: AskResult | null }) {
  if (!result) return <Empty />;
  const searches =
    result.mode === "agentic" ? result.trace.filter((t) => t.type === "tool_call").length : 1;
  const rows: [string, string][] = [
    ["Provider", result.provider],
    ["Model", result.model],
    ["Mode", result.mode === "agentic" ? "Agentic" : "Single-pass"],
    ["Searches", String(searches)],
    ["Passages retrieved", String(result.passages.length)],
    ["Passages cited", String(result.cited.length)],
    ["Round trip", `${(result.latencyMs / 1000).toFixed(1)}s`],
  ];
  return (
    <div className="flex flex-col gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{k}</span>
          <span className="text-right font-semibold">{v}</span>
        </div>
      ))}
      <p className="mt-2 text-xs text-muted-foreground">
        Round trip is measured in your browser, from send to answer.
      </p>
    </div>
  );
}

function clampTopK(value: string): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 5;
}

function ControlsTab() {
  const { topK, setTopK, renderMarkdown, setRenderMarkdown } = useChat();
  const seg = "rounded-lg px-3 py-1.5 text-sm font-semibold";
  const on = "bg-accent text-white dark:text-[#0B1220]";

  return (
    <div className="flex flex-col gap-4 text-sm">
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
