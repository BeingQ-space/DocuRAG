"use client";

import { duration, num } from "./locale";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { scrollWithin } from "./scroll";
import { SwitchRow } from "./ui-controls";
import { Icon } from "./icons";
import { PROVIDER_LABEL, scopeLabel, useChat, type AskResult, type Passage, type RailTab } from "./chat-context";
import { CopyButton } from "./copy-button";
import { traceCopy } from "./copy-text";
import { PageViewer, type ViewTarget } from "./page-viewer";
import { useTicker } from "./live-progress";
import { stepLabel } from "./progress";
import { fullLocation, shortLocation } from "./location";

// How the passages were found, for the Trace title: " by meaning and keywords, reranked".
function searchHow(passages: Passage[]): string {
  const hybrid = passages.some((p) => p.found_by != null);
  const reranked = passages.some((p) => p.rerank_score != null);
  if (!hybrid && !reranked) return "";
  return ` by ${hybrid ? "meaning and keywords" : "meaning"}${reranked ? ", reranked" : ""}`;
}

const TABS: RailTab[] = ["Trace", "Citations", "Backend", "Controls"];

export function ActivityPanel() {
  const { lastResult, inspectedResult, inspected, clearInspect, railTab: tab, setRailTab: setTab, railCollapsed: collapsed, setRailCollapsed, prefs, setPref } =
    useChat();
  // A clicked citation shows that answer's details; otherwise the latest answer's.
  const result = inspectedResult ?? lastResult;
  const highlight = inspectedResult && inspected ? { index: inspected.index, nonce: inspected.nonce } : null;
  const split = prefs.railSplit && !collapsed;
  const lower = prefs.railLowerTab;
  const fade = `transition-opacity duration-200 motion-reduce:transition-none ${
    collapsed ? "pointer-events-none opacity-0" : "opacity-100"
  }`;

  // The halves never show the same tab: when something else (a clicked citation)
  // moves the upper half onto the lower half's tab, the lower half takes the old one.
  const prevUpper = useRef(tab);
  useEffect(() => {
    if (split && tab === lower && prevUpper.current !== tab) setPref("railLowerTab", prevUpper.current);
    prevUpper.current = tab;
  }, [tab, split, lower, setPref]);

  function pickUpper(t: RailTab) {
    if (split && t === lower) setPref("railLowerTab", tab); // swap
    setTab(t);
  }
  function pickLower(t: RailTab) {
    if (t === tab) setTab(lower); // swap
    setPref("railLowerTab", t);
  }

  const body = (t: RailTab) =>
    t === "Trace" ? <TraceTab result={result} /> : t === "Citations" ? <CitationsTab result={result} highlight={highlight} /> : t === "Backend" ? <BackendTab result={result} /> : <ControlsTab />;

  return (
    <aside
      aria-label="Agent activity"
      className={`flex min-h-0 flex-col overflow-hidden transition-[width] duration-300 ease-out motion-reduce:transition-none max-[680px]:hidden ${
        collapsed ? "w-16" : "w-[300px]"
      }`}
    >
      {/* Fixed-width contents: the panel's width animates and clips them. */}
      <div className={`flex min-h-0 w-[300px] flex-1 flex-col gap-5 p-5 ${split ? "overflow-hidden" : "overflow-y-auto"}`}>
        <div className="-ml-2.5 flex items-center gap-3">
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
          <h2 inert={collapsed} className={`flex-1 text-sm font-bold ${fade}`}>
            Activity
          </h2>
          <button
            type="button"
            inert={collapsed}
            onClick={() => setPref("railSplit", !prefs.railSplit)}
            aria-pressed={prefs.railSplit}
            aria-label={prefs.railSplit ? "Show one view" : "Split into two views"}
            title={prefs.railSplit ? "Show one view" : "Split into two views, one above the other"}
            className={`rounded-lg p-1.5 transition-colors ${fade} ${prefs.railSplit ? "bg-accent/15 text-accent" : "text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground"}`}
          >
            <Icon name="split" />
          </button>
        </div>

        {inspectedResult && inspectedResult !== lastResult && (
          <p inert={collapsed} className={`flex items-center justify-between gap-2 rounded-lg bg-accent/10 px-2.5 py-1.5 text-xs ${fade}`}>
            <span className="text-muted-foreground">Showing an earlier answer</span>
            <button type="button" onClick={clearInspect} className="font-semibold text-accent">
              Show latest
            </button>
          </p>
        )}

        {split ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            {([["upper", tab, pickUpper], ["lower", lower, pickLower]] as const).map(([half, value, pick]) => (
              <section
                key={half}
                aria-label={half === "upper" ? "Upper view" : "Lower view"}
                className={`flex min-h-0 flex-1 basis-0 flex-col gap-2.5 ${half === "lower" ? "border-t border-muted-foreground/15 pt-4" : ""}`}
              >
                <Tabs value={value} onPick={pick} label={half === "upper" ? "Upper view" : "Lower view"} compact />
                <div className="min-h-0 flex-1 overflow-y-auto pr-1">{body(value)}</div>
              </section>
            ))}
          </div>
        ) : (
          <>
            <Tabs value={tab} onPick={pickUpper} label="Activity view" inert={collapsed} className={fade} />
            <div inert={collapsed} className={fade}>
              {body(tab)}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

// Same segmented style as the Chat | Terminal switch, in four equal columns.
function Tabs({ value, onPick, label, compact = false, inert, className = "" }: {
  value: RailTab;
  onPick: (t: RailTab) => void;
  label: string;
  compact?: boolean;
  inert?: boolean;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} inert={inert} className={`glass grid grid-cols-4 gap-0.5 rounded-xl p-0.5 ${className}`}>
      {TABS.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={value === t}
          onClick={() => onPick(t)}
          className={`rounded-lg px-1 ${compact ? "py-1" : "py-1.5"} text-xs transition-colors duration-200 motion-reduce:transition-none ${
            value === t ? "bg-accent font-bold text-on-accent" : "font-semibold text-muted-foreground hover:text-foreground"
          }`}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

function Empty() {
  return <p className="text-sm text-muted-foreground">Ask a question to see how it was answered.</p>;
}

// ---------- Trace: how the answer was made, as a timeline ----------

type StepKind = "route" | "memory" | "search" | "answer" | "check" | "freeform" | "limit" | "wake";
type Step = { kind: StepKind; title: string; detail?: ReactNode; ms?: number | null; more?: ReactNode; warn?: boolean; live?: boolean /* happening now: the Trace builds while an answer is made */ };

function formatMs(ms: number): string {
  return duration(ms);
}

function StepIcon({ kind }: { kind: StepKind }) {
  const paths: Record<StepKind, ReactNode> = {
    route: <path d="M6 4v6a4 4 0 0 0 4 4h8M14 10l4 4-4 4M6 20v-4" />,
    memory: <path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2" />,
    search: <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />,
    answer: <path d="M5 5h14v10H9l-4 4V5z" />,
    check: <path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3zM9 12l2 2 4-4" />,
    freeform: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />,
    limit: <path d="M12 8v5M12 16.5v.5M10.3 3.9L2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />,
    wake: <path d="M12 3v2M12 19v2M5 5l1.4 1.4M17.6 17.6L19 19M3 12h2M19 12h2M5 19l1.4-1.4M17.6 6.4L19 5M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />,
  };
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[kind]}
    </svg>
  );
}

function Timeline({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 && (
            <span aria-hidden="true" className="absolute bottom-0 left-[13px] top-7 w-px bg-muted-foreground/20" />
          )}
          <span
            className={`relative flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${
              s.warn ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-accent/15 text-accent"
            } ${s.live ? "ring-2 ring-accent ring-offset-1 ring-offset-transparent animate-pulse motion-reduce:animate-none" : ""}`}
          >
            <StepIcon kind={s.kind} />
          </span>
          <div className="min-w-0 flex-1 pt-1">
            <div className="flex items-baseline justify-between gap-2">
              <p className={`text-sm font-semibold ${s.live ? "text-accent" : ""}`}>{s.title}</p>
              {s.ms != null && <span className="flex-shrink-0 text-[11px] tabular-nums text-muted-foreground">{formatMs(s.ms)}</span>}
            </div>
            {s.detail && <div className="mt-1 text-xs text-muted-foreground">{s.detail}</div>}
            {s.more && (
              <details className="mt-1 text-xs">
                <summary className="text-muted-foreground hover:text-foreground">Details</summary>
                <div className="mt-1 text-muted-foreground">{s.more}</div>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

// Retrieved passages as chips: number, page, and distance (lower = closer); cited ones highlighted.
function PassageChips({ result }: { result: AskResult }) {
  return (
    <div className="flex flex-wrap gap-1">
      {result.passages.map((p) => (
        <span
          key={p.index}
          title={`${p.source}, ${fullLocation(p)}${p.distance != null ? `, distance ${p.distance.toFixed(3)}` : ""}${p.ocr ? ", read with OCR" : ""}`}
          className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
            result.cited.includes(p.index) ? "bg-accent/15 text-accent" : "bg-muted-foreground/10 text-muted-foreground"
          }`}
        >
          [{p.index}] {shortLocation(p)}
          {p.distance != null && <span className="ml-1 font-normal opacity-80">{p.distance.toFixed(2)}</span>}
        </span>
      ))}
    </div>
  );
}

function buildSteps(r: AskResult): Step[] {
  const t = r.timings ?? {};
  const steps: Step[] = [];
  const files = new Set(r.passages.map((p) => p.source)).size;
  if (r.mode === "freeform") {
    steps.push({ kind: "freeform", title: "Freeform: no search", detail: "Answered from the model's own knowledge, not your files." });
  } else {
    if (r.within) {
      steps.push({
        kind: "search",
        title: `Asked within ${scopeLabel(r.within)}`,
        detail: r.within.documents.join(", "),
      });
    }
    if (r.meta.route) {
      steps.push({
        kind: "route",
        title: r.meta.route === "chat" ? "Routed: no search needed" : "Routed: search your files",
        detail: r.meta.route === "chat" ? "Judged small talk or a question about DocuRAG." : undefined,
        ms: t.route_ms,
        more: r.plannerReply ? <code className="break-all rounded bg-muted-foreground/15 px-1 py-0.5">{r.plannerReply}</code> : undefined,
      });
    }
    if (r.historyTurns > 0) {
      steps.push({
        kind: "memory",
        title: `Memory: ${r.historyTurns} earlier turn${r.historyTurns === 1 ? "" : "s"}`,
        detail: r.searchQuery ? <>Follow-up rewritten to &ldquo;{r.searchQuery}&rdquo;</> : undefined,
        ms: t.rewrite_ms,
      });
    }
    if (r.mode === "agentic") {
      let n = 0;
      for (const s of r.trace) {
        if (s.type === "tool_call") {
          n += 1;
          steps.push({
            kind: "search",
            title: `Search ${n}: “${s.query ?? ""}”`,
            detail: s.results != null ? `${s.results} passages${s.new != null ? `, ${s.new} new` : ""}` : undefined,
            ms: s.ms,
            more: s.decide_ms != null ? `The model took ${formatMs(s.decide_ms)} to decide on this search.` : undefined,
          });
        } else if (s.type === "max_iterations_reached") {
          steps.push({ kind: "limit", title: "Stopped at the step limit", detail: "The answer shows the latest passages, unverified.", warn: true });
        }
      }
      if (r.passages.length > 0) {
        steps.push({ kind: "search", title: `All passages: ${r.passages.length} from ${files} file${files === 1 ? "" : "s"}`, detail: <PassageChips result={r} /> });
      }
    } else if (r.meta.route !== "chat") {
      steps.push({
        kind: "search",
        title: `Searched your files${searchHow(r.passages)}: ${r.passages.length} passage${r.passages.length === 1 ? "" : "s"} from ${files} file${files === 1 ? "" : "s"}`,
        detail: <PassageChips result={r} />,
        ms: t.retrieve_ms,
      });
    }
  }
  for (const note of r.notes ?? []) {
    steps.push({ kind: "limit", title: "Corrected along the way", detail: note, warn: true });
  }
  const final = r.trace.find((s) => s.type === "final_answer");
  const tokens = r.meta.inputTokens !== null || r.meta.outputTokens !== null
    ? `${num(r.meta.inputTokens ?? 0)} in, ${num(r.meta.outputTokens ?? 0)} out tokens`
    : null;
  steps.push({
    kind: "answer",
    title: "Answered",
    detail: [r.meta.reportedModel ?? r.meta.model, tokens].filter(Boolean).join(", "),
    ms: t.generate_ms ?? final?.ms ?? null,
  });
  if (r.mode !== "freeform" && r.meta.route !== "chat" && r.passages.length > 0) {
    const weak = r.citationCheck.filter((c) => !c.supported).length;
    steps.push({
      kind: "check",
      title: r.citationCheck.length === 0
        ? "Citation check: nothing to check"
        : weak
          ? `Citation check: ${weak} of ${r.citationCheck.length} may not be supported`
          : `Citation check: all ${r.citationCheck.length} cited sentences supported`,
      detail: `${r.cited.length} of ${r.passages.length} passages cited`,
      warn: weak > 0,
    });
  }
  return steps;
}

const STAGE_KIND: Record<string, StepKind> = {
  wake: "wake", route: "route", reply: "answer", reroute: "route", rewrite: "memory", search: "search", rerank: "search", decide: "route", write: "answer",
};

// The Trace while an answer is being made: each stage as it happens, the current one pulsing.
function LiveTrace() {
  const { progress, selection } = useChat();
  const now = useTicker(true);
  const model = selection?.model ?? "the model";
  const first = progress[0]?.startedAt;
  const steps: Step[] = progress.map((p) => ({
    kind: p.stage === "write" && p.detail.freeform ? "freeform" : (STAGE_KIND[p.stage] ?? "route"),
    title: stepLabel(p, model),
    ms: p.state === "done" ? p.ms : now !== null ? now - p.startedAt : undefined,
    live: p.state === "running",
  }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="rounded-full bg-accent/15 px-2 py-0.5 font-semibold text-accent">Answering now</span>
        {first !== undefined && now !== null && <span className="tabular-nums">{formatMs(now - first)} so far</span>}
      </div>
      {steps.length ? <Timeline steps={steps} /> : <p className="text-sm text-muted-foreground">Sending your question...</p>}
    </div>
  );
}

function TraceTab({ result }: { result: AskResult | null }) {
  const { loading, prefs } = useChat();
  if (loading) return <LiveTrace />;
  if (!result) return <Empty />;
  const mode = result.mode === "freeform" ? "Freeform" : result.mode === "agentic" ? "Agentic" : "Single-pass";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="rounded-full bg-muted-foreground/10 px-2 py-0.5 font-semibold">{mode}</span>
        <span className="flex items-center gap-1">
          <span className="tabular-nums">Total {formatMs(result.meta.latencyMs)}</span>
          <CopyButton text={traceCopy(result, prefs)} label="Copy this Trace as Markdown" />
        </span>
      </div>
      <Timeline steps={buildSteps(result)} />
    </div>
  );
}

function CitationsTab({ result, highlight }: { result: AskResult | null; highlight: { index: number; nonce: number } | null }) {
  if (!result) return <Empty />;
  if (result.passages.length === 0) {
    return <p className="text-sm text-muted-foreground">No passages were retrieved.</p>;
  }
  // A new answer or a newly clicked citation starts fresh: groups open, filters off,
  // and the clicked passage expanded, so it can't be hidden.
  return <CitationsList key={`${result.question}|${result.answer.length}|${highlight?.nonce ?? 0}`} result={result} highlight={highlight} />;
}

function CitationsList({ result, highlight }: { result: AskResult; highlight: { index: number; nonce: number } | null }) {
  const [viewing, setViewing] = useState<ViewTarget | null>(null);
  const [citedOnly, setCitedOnly] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState<Set<number>>(() => new Set(highlight ? [highlight.index] : []));
  useEffect(() => {
    if (highlight) scrollWithin(document.getElementById(`passage-${highlight.index}`), "nearest");
  }, [highlight]);

  const groups = new Map<string, AskResult["passages"]>();
  for (const p of result.passages) groups.set(p.source, [...(groups.get(p.source) ?? []), p]);
  const ds = result.passages.map((p) => p.distance).filter((d): d is number => d != null);
  const lo = Math.min(...ds), hi = Math.max(...ds);
  const closeness = (d: number) => (hi > lo ? 0.25 + 0.75 * ((hi - d) / (hi - lo)) : 1);
  const allOpen = open.size === result.passages.length;
  const toggle = <T,>(set: Set<T>, value: T) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {result.passages.length} passage{result.passages.length === 1 ? "" : "s"} from {groups.size} file{groups.size === 1 ? "" : "s"}, {result.cited.length} cited
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={citedOnly}
            onClick={() => setCitedOnly((v) => !v)}
            className={`rounded-full px-2 py-0.5 font-semibold transition-colors ${citedOnly ? "bg-accent text-on-accent" : "bg-muted-foreground/10 text-muted-foreground hover:text-foreground"}`}
          >
            Cited only
          </button>
          <button
            type="button"
            onClick={() => setOpen(allOpen ? new Set() : new Set(result.passages.map((p) => p.index)))}
            className="rounded-full px-2 py-0.5 font-semibold text-muted-foreground hover:text-foreground"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </span>
      </div>
      {[...groups.entries()].map(([source, passages]) => {
        const shown = citedOnly ? passages.filter((p) => result.cited.includes(p.index)) : passages;
        if (shown.length === 0) return null;
        const groupOpen = !closed.has(source);
        const cited = passages.filter((p) => result.cited.includes(p.index)).length;
        return (
          <section key={source} className="glass rounded-xl">
            <button
              type="button"
              aria-expanded={groupOpen}
              onClick={() => setClosed(toggle(closed, source))}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
            >
              <span className="flex-shrink-0 text-accent">
                <Icon name="file" size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={source}>
                {source}
              </span>
              {cited > 0 && <span className="flex-shrink-0 rounded-full bg-accent/15 px-1.5 py-0.5 text-[11px] font-semibold text-accent">{cited} cited</span>}
              <span className="flex-shrink-0 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                {shown.length}
              </span>
              <span className={`flex-shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${groupOpen ? "" : "-rotate-90"}`}>
                <Icon name="chevron" size={14} />
              </span>
            </button>
            {groupOpen && (
              <ul className="flex flex-col gap-1 px-1.5 pb-1.5">
                {shown.map((p) => {
                  const isCited = result.cited.includes(p.index);
                  const weak = isCited && weakOnly(result, p.index);
                  const isOpen = open.has(p.index);
                  const hot = highlight?.index === p.index;
                  return (
                    <li
                      key={p.index}
                      id={`passage-${p.index}`}
                      className={`rounded-lg transition-shadow duration-300 ${hot ? "ring-2 ring-accent" : ""} ${isOpen ? "bg-muted-foreground/5" : ""}`}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(toggle(open, p.index))}
                        className="flex w-full flex-col gap-1 rounded-lg px-1.5 py-1.5 text-left text-xs hover:bg-muted-foreground/10"
                      >
                        {/* Line 1: number, where it is, open/close. Line 2: closeness and badges,
                            which wrap inside the panel instead of running past its edge. */}
                        <span className="flex w-full min-w-0 items-center gap-2">
                          <span
                            className={`flex h-5 min-w-5 flex-shrink-0 items-center justify-center rounded-md px-1 text-[11px] font-bold ${
                              isCited ? "bg-accent text-on-accent" : "bg-muted-foreground/15 text-muted-foreground"
                            }`}
                          >
                            {p.index}
                          </span>
                          <span className="min-w-0 flex-1 truncate tabular-nums text-muted-foreground" title={fullLocation(p)}>
                            {fullLocation(p)}
                          </span>
                          <span className={`flex-shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}>
                            <Icon name="chevron" size={12} />
                          </span>
                        </span>
                        {(p.distance != null || weak || p.found_by === "keywords" || p.found_by === "both" || p.ocr) && (
                          <span className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pl-7">
                            {p.distance != null && (
                              <span className="flex items-center gap-1.5" title={`Distance ${p.distance.toFixed(3)} (lower is closer)`}>
                                <span className="h-1.5 w-12 rounded-full bg-muted-foreground/15" aria-hidden="true">
                                  <span className="block h-1.5 rounded-full bg-accent" style={{ width: `${Math.round(closeness(p.distance) * 100)}%` }} />
                                </span>
                                <span className="tabular-nums text-muted-foreground">{p.distance.toFixed(2)}</span>
                              </span>
                            )}
                            <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
                              {weak && <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">weak</span>}
                              {(p.found_by === "keywords" || p.found_by === "both") && (
                                <span
                                  title={p.found_by === "both" ? "Found by keyword and meaning search" : "Found by keyword search only"}
                                  className="rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground"
                                >
                                  keywords
                                </span>
                              )}
                              {p.ocr && <span className="rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">OCR</span>}
                            </span>
                          </span>
                        )}
                      </button>
                      {isOpen && (p.rerank_score != null || p.found_by) && (
                        <p className="px-2 pt-0.5 text-[11px] text-muted-foreground">
                          {p.rerank_score != null && <span title="Reranker score (higher is closer)">Reranker score {p.rerank_score.toFixed(2)}. </span>}
                          {p.found_by && `Found by ${p.found_by === "both" ? "keyword and meaning" : p.found_by === "keywords" ? "keyword" : "meaning"} search.`}
                        </p>
                      )}
                      {isOpen && <p className="whitespace-pre-wrap px-2 pb-1 pt-0.5 text-xs leading-relaxed text-muted-foreground">{p.text}</p>}
                      {isOpen && (
                        <button
                          type="button"
                          onClick={() => setViewing({ source: p.source, page: p.page, text: p.text, location: fullLocation(p) })}
                          className="mx-2 mb-2.5 flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent"
                        >
                          <Icon name="eye" size={13} />
                          {/\.(pdf|png|jpe?g|tiff?|webp|bmp)$/i.test(p.source) ? "View the page" : "View it in the file"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
      {viewing && <PageViewer target={viewing} onClose={() => setViewing(null)} />}
    </div>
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
      : `${num(m.inputTokens ?? 0)} / ${num(m.outputTokens ?? 0)}`;
  const rows: [string, string][] = [
    ["Provider", PROVIDER_LABEL[m.provider] ?? m.provider],
    ["Model requested", m.model],
    ["Model reported", m.reportedModel ?? "not reported"],
    ["Model load", load],
    ["Tokens in / out", tokens],
    ["Mode", result.mode === "freeform" ? "Freeform (no files)" : result.mode === "agentic" ? "Agentic" : "Single-pass"],
    ["Instructions", result.instructions === "replaced" ? "Yours" : result.instructions === "added" ? "DocuRAG's, plus yours" : "DocuRAG's"],
    [
      "Time by stage",
      Object.entries(result.timings ?? {})
        .map(([k, v]) => `${({ route_ms: "route", rewrite_ms: "rewrite", retrieve_ms: "search", generate_ms: "answer" } as Record<string, string>)[k] ?? k} ${formatMs(v)}`)
        .join(", ") || "–",
    ],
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
    ["Round trip", duration(m.latencyMs)],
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
  const {
    topK,
    setTopK,
    memory,
    setMemory,
    smallTalk,
    setSmallTalk,
    agentic,
    setAgentic,
  } = useChat();

  return (
    <div className="flex flex-col gap-4 text-sm">
      <SwitchRow
        label="Agentic mode"
        checked={agentic}
        onChange={setAgentic}
        hint="The model decides whether and what to search, and can search again. Slower; each step shows in Trace. Not used in Freeform."
      />
      <SwitchRow
        label="Conversation memory"
        checked={memory}
        onChange={setMemory}
        hint={
          <>
            Sends up to 6 earlier turns of the branch you&apos;re viewing, so follow-ups like &ldquo;turn that into
            bullets&rdquo; work.
          </>
        }
      />
      <SwitchRow
        label="Skip search for small talk"
        checked={smallTalk}
        onChange={setSmallTalk}
        hint="A quick extra model call decides whether a message needs your documents. Single-pass only; agentic mode decides on its own."
      />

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
            className="flex-1 accent-accent"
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
    </div>
  );
}
