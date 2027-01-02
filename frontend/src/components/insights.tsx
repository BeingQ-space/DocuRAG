"use client";

import { locale, num } from "./locale";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Panel } from "./ui-controls";
import { BarList, Columns, Donut, SplitBar, Sparkline } from "./charts";
import { fetchDocuments, type DocFile } from "./documents-api";
import { useNow } from "./time-ago";
import { API_URL, PROVIDER_LABEL, useChat, type Conversation, type Turn, type Version } from "./chat-context";
import { Icon } from "./icons";
import { NetworkSummary } from "./network";

// ---------- shapes returned by GET /stats ----------


// How passages are found: "Meaning only", or "Meaning and keywords", plus the reranker if one is set.
export function searchLabel(retrieval?: string, reranker?: string): string {
  const base = retrieval === "hybrid" ? "Meaning and keywords" : "Meaning only";
  return reranker ? `${base}, reranked with ${reranker.split("/").pop()}` : base;
}

type Failed = { error: string };

type SystemStats = {
  platform: string;
  python: string;
  cpu_count: number;
  cpu_percent: number;
  memory_total: number;
  memory_used: number;
  memory_percent: number;
  process_memory: number;
  disk_total: number;
  disk_free: number;
  uptime_seconds: number;
  in_docker?: boolean;
};

type OllamaModel = {
  name: string;
  size: number;
  size_vram: number;
  gpu_share: number | null;
  expires_at: string | null;
  parameter_size: string | null;
  quantization: string | null;
};

type AcceleratorStats = {
  onnx_providers: string[];
  ollama_running: boolean;
  ollama_models: OllamaModel[];
  gpu_note: string;
};

type IndexStats = {
  collection: string;
  chunks: number;
  files_indexed: number;
  pdfs_in_folder: number;
  pdf_bytes: number;
  index_bytes: number;
  embedding_backend: string;
  embedding_model: string;
  chunk_size: number;
  chunk_strategy?: string;
  chunk_headers?: boolean;
  chunk_overlap: number;
  retrieval?: string;
  reranker?: string;
};

type Stats = {
  system: SystemStats | Failed;
  accelerators: AcceleratorStats | Failed;
  index: IndexStats | Failed;
};

const POLL_MS = 5000;
const HISTORY = 60; // readings kept for the sparklines: 5 minutes at one every 5 s

type Reading = { cpu: number; memory: number };

function failed(section: object): section is Failed {
  return "error" in section;
}

// ---------- formatting ----------

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  return `${i === 0 || v >= 10 ? num(v, 0) : num(v, 1)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seconds}s`;
}

// ---------- usage from saved chats ----------

export type ModelUsage = {
  model: string;
  provider: string;
  answers: number;
  inputTokens: number;
  outputTokens: number;
  avgSeconds: number;
  coldLoads: number;
};

export type Usage = {
  chats: number;
  questions: number;
  answers: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  models: ModelUsage[];
};

// Totals across every saved chat and every version, not just the shown branches.
// Which answers a filter keeps (Insights' filter bar); none given keeps everything.
export type Keep = (v: Version) => boolean;
function hasKept(turn: Turn | null, keep: Keep): boolean {
  return !!turn && turn.versions.some((v) => keep(v) || hasKept(v.next, keep));
}

export function usageStats(conversations: Conversation[], keep?: Keep): Usage {
  const totals = { chats: 0, questions: 0, answers: 0, errors: 0, inputTokens: 0, outputTokens: 0 };
  const rows = new Map<string, { usage: ModelUsage; totalMs: number }>();

  function walk(turn: Turn | null) {
    if (!turn) return;
    for (const v of turn.versions) {
      if (keep && !keep(v)) {
        walk(v.next);
        continue;
      }
      totals.questions++;
      if (v.reply?.role === "assistant") {
        const m = v.reply.meta;
        const name = m.reportedModel ?? m.model;
        const key = `${m.provider}::${name}`;
        const row = rows.get(key) ?? {
          usage: { model: name, provider: m.provider, answers: 0, inputTokens: 0, outputTokens: 0, avgSeconds: 0, coldLoads: 0 },
          totalMs: 0,
        };
        totals.answers++;
        totals.inputTokens += m.inputTokens ?? 0;
        totals.outputTokens += m.outputTokens ?? 0;
        row.usage.answers++;
        row.usage.inputTokens += m.inputTokens ?? 0;
        row.usage.outputTokens += m.outputTokens ?? 0;
        if (m.loadSeconds !== null && m.loadSeconds >= 0.5) row.usage.coldLoads++;
        row.totalMs += m.latencyMs;
        rows.set(key, row);
      } else if (v.reply?.role === "error") {
        totals.errors++;
      }
      walk(v.next);
    }
  }

  for (const c of conversations) {
    if (c.root && (!keep || hasKept(c.root, keep))) totals.chats++;
    walk(c.root);
  }
  const models = [...rows.values()]
    .map((r) => ({ ...r.usage, avgSeconds: r.usage.answers ? r.totalMs / r.usage.answers / 1000 : 0 }))
    .sort((a, b) => b.answers - a.answers);
  return { ...totals, models };
}

// How answers were made, across every saved chat and version: modes, routing,
// citation checks, and when questions were asked (for the opt-in activity chart).
export type AnswerStats = {
  sourced: number;
  freeform: number;
  singlePass: number;
  agentic: number;
  searched: number;
  noSearch: number;
  supported: number;
  flagged: number;
  uncitedAnswers: number;
  askedAt: number[];
};

export function answerStats(conversations: Conversation[], keep?: Keep): AnswerStats {
  const out: AnswerStats = { sourced: 0, freeform: 0, singlePass: 0, agentic: 0, searched: 0, noSearch: 0, supported: 0, flagged: 0, uncitedAnswers: 0, askedAt: [] };
  function walk(turn: Turn | null) {
    if (!turn) return;
    for (const v of turn.versions) {
      if (keep && !keep(v)) {
        walk(v.next);
        continue;
      }
      if (v.askedAt) out.askedAt.push(v.askedAt);
      if (v.reply?.role === "assistant") {
        const m = v.reply.meta;
        if (m.freeform) out.freeform++;
        else {
          out.sourced++;
          if (v.result?.mode === "agentic") out.agentic++;
          else out.singlePass++;
          if (m.route === "chat") out.noSearch++;
          else out.searched++;
        }
        for (const c of v.reply.citationCheck ?? []) {
          if (c.supported) out.supported++;
          else out.flagged++;
        }
        if ((v.reply.uncited?.length ?? 0) > 0) out.uncitedAnswers++;
      }
      walk(v.next);
    }
  }
  for (const c of conversations) walk(c.root);
  return out;
}

// ---------- building blocks ----------

// "usage" meters turn amber at 85% and red at 95%; "plain" ones (where
// higher is good, like GPU share) always use the accent color.
function Meter({
  label,
  percent,
  detail,
  tone = "plain",
}: {
  label: string;
  percent: number;
  detail: string;
  tone?: "usage" | "plain";
}) {
  const value = Math.min(100, Math.max(0, percent));
  const color = tone === "usage" && value >= 95 ? "bg-red-500" : tone === "usage" && value >= 85 ? "bg-amber-500" : "bg-accent";
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-right font-semibold">{detail}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value)}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted-foreground/15"
      >
        <div
          className={`h-full rounded-full transition-[width,background-color] duration-500 motion-reduce:transition-none ${color}`}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-words text-right font-semibold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Tiles({ items }: { items: [string, string][] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-xl bg-muted-foreground/10 px-3 py-2.5">
          <p className="text-xs text-muted-foreground">{k}</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{v}</p>
        </div>
      ))}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

// ---------- cards ----------

function SystemCard({ s, history, details }: { s?: SystemStats | Failed; history: Reading[]; details: boolean }) {
  const subtitle =
    s && !failed(s) && s.in_docker
      ? "The Docker container running the API, not your Mac itself"
      : "The machine running the API";
  return (
    <Panel id="ins-system" title="System" icon="cpu" subtitle={subtitle}>
      {!s ? (
        <Note>Loading...</Note>
      ) : failed(s) ? (
        <Note>Unavailable: {s.error}</Note>
      ) : (
        <>
          <Meter label="CPU" tone="usage" percent={s.cpu_percent} detail={details ? `${s.cpu_percent.toFixed(0)}% of ${s.cpu_count} cores` : `${s.cpu_percent.toFixed(0)}%`} />
          <Meter
            tone="usage"
            label="Memory"
            percent={s.memory_percent}
            detail={details ? `${formatBytes(s.memory_used)} of ${formatBytes(s.memory_total)}` : `${s.memory_percent.toFixed(0)}%`}
          />
          <Meter
            tone="usage"
            label="Disk (data folder)"
            percent={s.disk_total ? (1 - s.disk_free / s.disk_total) * 100 : 0}
            detail={details ? `${formatBytes(s.disk_free)} free of ${formatBytes(s.disk_total)}` : `${formatBytes(s.disk_free)} free`}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Sparkline label="CPU, last few minutes" values={history.map((h) => h.cpu)} />
            <Sparkline label="Memory, last few minutes" values={history.map((h) => h.memory)} />
          </div>
          <Rows
            rows={[
              ["API process memory", formatBytes(s.process_memory)],
              ["API uptime", formatDuration(s.uptime_seconds)],
              ...(details
                ? ([
                    ["Python", s.python],
                    ["Platform", s.platform],
                  ] as [string, string][])
                : []),
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function unloadText(expiresAt: string | null, fetchedAt: number | null): string {
  if (!expiresAt || fetchedAt === null) return "";
  const minutes = Math.round((new Date(expiresAt).getTime() - fetchedAt) / 60000);
  if (minutes > 24 * 60) return "stays loaded";
  if (minutes <= 0) return "unloading now";
  return `unloads in ~${minutes} min`;
}

function AcceleratorCard({ a, fetchedAt, details }: { a?: AcceleratorStats | Failed; fetchedAt: number | null; details: boolean }) {
  return (
    <Panel id="ins-accel" title="Models and acceleration" icon="chip" subtitle="What's loaded right now and where it runs">
      {!a ? (
        <Note>Loading...</Note>
      ) : failed(a) ? (
        <Note>Unavailable: {a.error}</Note>
      ) : (
        <>
          {!a.ollama_running ? (
            <Note>Ollama isn&apos;t running (or isn&apos;t reachable from the API).</Note>
          ) : a.ollama_models.length === 0 ? (
            <Note>No Ollama models loaded right now. They load on first use and unload after a few idle minutes.</Note>
          ) : (
            a.ollama_models.map((m) => (
              <div key={m.name} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold">{m.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {[m.parameter_size, m.quantization, unloadText(m.expires_at, fetchedAt)].filter(Boolean).join(", ")}
                  </span>
                </div>
                <Meter
                  label="In GPU memory"
                  percent={(m.gpu_share ?? 0) * 100}
                  detail={`${formatBytes(m.size_vram)} of ${formatBytes(m.size)} (${Math.round((m.gpu_share ?? 0) * 100)}%)`}
                />
              </div>
            ))
          )}
          {details ? (
            <>
              <Rows rows={[["Embedding runtimes available", a.onnx_providers.join(", ") || "unknown"]]} />
              <p className="text-xs text-muted-foreground">{a.gpu_note}</p>
            </>
          ) : (
            <Note>Hardware details are hidden (Settings, Privacy, System details).</Note>
          )}
        </>
      )}
    </Panel>
  );
}

function IndexCard({ i }: { i?: IndexStats | Failed }) {
  return (
    <Panel id="ins-index" title="Document index" icon="database" subtitle="What's searchable, and how it's stored">
      {!i ? (
        <Note>Loading...</Note>
      ) : failed(i) ? (
        <Note>Unavailable: {i.error}</Note>
      ) : (
        <>
          <Tiles
            items={[
              ["Chunks", num(i.chunks)],
              ["Files indexed", num(i.files_indexed)],
              ["Files in folder", num(i.pdfs_in_folder)],
              ["Index size", formatBytes(i.index_bytes)],
            ]}
          />
          {i.pdfs_in_folder > i.files_indexed && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {i.pdfs_in_folder - i.files_indexed} file{i.pdfs_in_folder - i.files_indexed === 1 ? "" : "s"} in the folder
              {i.pdfs_in_folder - i.files_indexed === 1 ? " isn't" : " aren't"} indexed yet.
            </p>
          )}
          <Rows
            rows={[
              ["Folder size", formatBytes(i.pdf_bytes)],
              ["Embeddings", `${i.embedding_model} (${i.embedding_backend})`],
              [
                "Chunking",
                `${i.chunk_strategy === "sentences" ? "by sentence, " : ""}${i.chunk_size} characters, ${i.chunk_overlap} overlap${i.chunk_headers ? ", with headers" : ""}`,
              ],
              ["Search", searchLabel(i.retrieval, i.reranker)],
              ["Collection", i.collection],
            ]}
          />
        </>
      )}
    </Panel>
  );
}

type SortKey = "model" | "answers" | "tokens" | "avgSeconds" | "coldLoads";
function UsageCard({ u, filtered }: { u: Usage; filtered: boolean }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "answers", dir: -1 });
  const value = (m: Usage["models"][number]) =>
    sort.key === "model" ? m.model.toLowerCase() : sort.key === "tokens" ? m.inputTokens + m.outputTokens : m[sort.key];
  const models = [...u.models].sort((a, b) => {
    const x = value(a), y = value(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  });
  const head = (k: SortKey, label: string, right = true) => (
    <th className={`pb-2 font-semibold ${right ? "text-right" : ""}`} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => setSort((s0) => ({ key: k, dir: s0.key === k ? (s0.dir === 1 ? -1 : 1) : k === "model" ? 1 : -1 }))}
        className={`inline-flex items-center gap-1 rounded hover:text-foreground ${sort.key === k ? "text-foreground" : ""}`}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <span aria-hidden="true" className={sort.key === k ? "" : "opacity-0"}>{sort.dir === 1 ? "\u2191" : "\u2193"}</span>
      </button>
    </th>
  );
  return (
    <Panel id="ins-usage" title="Your usage" icon="chart" subtitle={filtered ? "Filtered: the chats and answers that match" : "From the chats saved in this browser, every version included"}>
      <Tiles
        items={[
          ["Chats", num(u.chats)],
          ["Questions", num(u.questions)],
          ["Answers", num(u.answers)],
          ["Tokens", num(u.inputTokens + u.outputTokens)],
        ]}
      />
      {u.models.length === 0 ? (
        <Note>No answers yet. Ask something in Chat.</Note>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                {head("model", "Model", false)}
                {head("answers", "Answers")}
                {head("tokens", "Tokens in / out")}
                {head("avgSeconds", "Avg time")}
                {head("coldLoads", "Cold loads")}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={`${m.provider}-${m.model}`} className="border-t border-muted-foreground/15">
                  <td className="py-2">
                    <span className="font-semibold">{m.model}</span>
                    <span className="block text-xs text-muted-foreground">{PROVIDER_LABEL[m.provider] ?? m.provider}</span>
                  </td>
                  <td className="py-2 text-right tabular-nums">{m.answers}</td>
                  <td className="py-2 text-right tabular-nums">
                    {num(m.inputTokens)} / {num(m.outputTokens)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{num(m.avgSeconds, 1)} s</td>
                  <td className="py-2 text-right tabular-nums">{m.coldLoads}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {u.errors > 0 && (
        <p className="text-xs text-muted-foreground">
          {u.errors} question{u.errors === 1 ? "" : "s"} ended in an error or interruption.
        </p>
      )}
    </Panel>
  );
}

// ---------- page ----------

function ModelChartCard({ u, filtered }: { u: Usage; filtered: boolean }) {
  return (
    <Panel id="ins-models" title="Model usage" icon="pie" subtitle={`${filtered ? "Filtered: " : ""}Answers per model, and how long each takes on average`}>
      {u.models.length === 0 ? (
        <Note>No answers yet.</Note>
      ) : (
        <>
          <Donut label="Answers per model" parts={u.models.map((m) => ({ label: m.model, value: m.answers }))} />
          <BarList label="Average time per answer" items={u.models.map((m) => ({ label: m.model, value: m.avgSeconds }))} format={(v) => `${num(v, 1)} s`} />
        </>
      )}
    </Panel>
  );
}

function HealthCard({ a, filtered }: { a: AnswerStats; filtered: boolean }) {
  const checked = a.supported + a.flagged;
  return (
    <Panel id="ins-health" title="Answer health" icon="heart" subtitle={`${filtered ? "Filtered: " : ""}How well cited sentences match their passages`}>
      {checked === 0 ? (
        <Note>No cited answers yet.</Note>
      ) : (
        <>
          <Donut
            label="Cited sentences"
            center={`${Math.round((a.supported / checked) * 100)}%`}
            parts={[
              { label: "Supported by their passage", value: a.supported },
              { label: "Flagged by the citation check", value: a.flagged },
            ]}
          />
          <Tiles
            items={[
              ["Cited sentences checked", num(checked)],
              ["Answers with uncited statements", num(a.uncitedAnswers)],
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function ModesCard({ a, filtered }: { a: AnswerStats; filtered: boolean }) {
  const total = a.sourced + a.freeform;
  return (
    <Panel id="ins-modes" title="Modes" icon="answers" subtitle={`${filtered ? "Filtered: " : ""}Where answers came from and how they were found`}>
      {total === 0 ? (
        <Note>No answers yet.</Note>
      ) : (
        <>
          <SplitBar label="Answer source" parts={[{ label: "Sourced", value: a.sourced }, { label: "Freeform", value: a.freeform }]} />
          <SplitBar label="Sourced answers: how they searched" parts={[{ label: "Single-pass", value: a.singlePass }, { label: "Agentic", value: a.agentic }]} />
          <SplitBar label="Sourced answers: routing" parts={[{ label: "Searched", value: a.searched }, { label: "No search needed", value: a.noSearch }]} />
        </>
      )}
    </Panel>
  );
}

function LibraryCard({ docs, names }: { docs: DocFile[] | null; names: boolean }) {
  const [order, setOrder] = useState<"largest" | "smallest" | "name">("largest");
  const [all8, setAll8] = useState(false);
  const label = (d: DocFile, i: number) => (names ? d.name : `Document ${i + 1}`);
  const indexed = (docs ?? [])
    .filter((d) => d.chunks > 0)
    .sort((a, b) => (order === "name" ? a.name.localeCompare(b.name) : order === "smallest" ? a.chunks - b.chunks : b.chunks - a.chunks));
  const shown = all8 ? indexed : indexed.slice(0, 8);
  const all = docs ?? [];
  return (
    <Panel id="ins-library" title="Library" icon="library" subtitle={names ? "Chunks per document and the kinds of files" : "Chunks per document (names hidden in Settings, Privacy)"}>
      {!docs ? (
        <Note>Loading...</Note>
      ) : all.length === 0 ? (
        <Note>No files yet.</Note>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Chunks per document</span>
            <span role="group" aria-label="Sort documents" className="well flex rounded-lg p-0.5 text-[11px]">
              {([["largest", "Largest"], ["smallest", "Smallest"], ["name", names ? "A to Z" : "By name"]] as const).map(([k, t]) => (
                <button key={k} type="button" aria-pressed={order === k} onClick={() => setOrder(k)} className={`rounded-md px-2 py-0.5 ${order === k ? "bg-accent font-semibold text-on-accent" : "text-muted-foreground hover:text-foreground"}`}>
                  {t}
                </button>
              ))}
            </span>
          </div>
          <BarList label="Chunks per document" items={shown.map((d, i) => ({ label: label(d, i), value: d.chunks }))} />
          {indexed.length > 8 && (
            <button type="button" onClick={() => setAll8((v) => !v)} className="self-start text-xs font-semibold text-accent">
              {all8 ? "Show 8" : `Show all ${indexed.length} indexed files`}
            </button>
          )}
          <Donut
            label="Kinds of files"
            parts={[
              { label: "PDFs with a text layer", value: all.filter((d) => d.kind === "pdf" && !d.ocr).length },
              { label: "PDFs read with OCR", value: all.filter((d) => d.kind === "pdf" && d.ocr).length },
              { label: "Images", value: all.filter((d) => d.kind === "image").length },
              { label: "Text and Markdown", value: all.filter((d) => d.kind === "text").length },
              { label: "Web pages and Word files", value: all.filter((d) => d.kind === "web" || d.kind === "word").length },
            ].filter((p) => p.value > 0)}
          />
          <Tiles
            items={[
              ["Password-protected", num(all.filter((d) => d.password_protected).length)],
              ["Need attention", num(all.filter((d) => d.status !== "indexed").length)],
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function ActivityCard({ a, show, filtered }: { a: AnswerStats; show: boolean; filtered?: boolean }) {
  const now = useNow();
  if (!show) {
    return (
      <Panel id="ins-activity" title="Activity over time" icon="activity" subtitle="Questions per day">
        <Note>Off, because it reveals when you use DocuRAG. Turn it on in Settings, Privacy, Activity over time.</Note>
      </Panel>
    );
  }
  const days: { label: string; value: number; title: string }[] = [];
  if (now) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    for (let i = 13; i >= 0; i--) {
      const day = new Date(start);
      day.setDate(start.getDate() - i);
      const next = new Date(day);
      next.setDate(day.getDate() + 1);
      days.push({
        label: String(day.getDate()),
        title: day.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" }),
        value: a.askedAt.filter((t) => t >= day.getTime() && t < next.getTime()).length,
      });
    }
  }
  return (
    <Panel id="ins-activity" title="Activity over time" icon="activity" subtitle={`${filtered ? "Filtered: " : ""}Questions per day, last 14 days (in this browser's time zone)`}>
      {now ? <Columns label="Questions per day" items={days} /> : <Note>Loading...</Note>}
    </Panel>
  );
}

const CARDS: [string, string][] = [
  ["ins-system", "System"], ["ins-index", "Document index"], ["ins-usage", "Your usage"], ["ins-health", "Answer health"], ["ins-activity", "Activity over time"],
  ["ins-network", "Network"], ["ins-accel", "Models and acceleration"], ["ins-library", "Library"], ["ins-models", "Model usage"], ["ins-modes", "Modes"],
];

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs ${value !== "all" ? "bg-accent/15 text-accent" : "bg-background/60"}`}>
      <span className="text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="max-w-44 bg-transparent font-semibold outline-none">
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

// Show or hide cards; remembered in this browser.
function CardsMenu({ hidden, setHidden }: { hidden: string[]; setHidden: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const shown = CARDS.length - hidden.filter((h) => CARDS.some(([id]) => id === h)).length;
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="glass flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold">
        <Icon name="list" size={13} /> Cards
        <span className="tabular-nums text-muted-foreground">{shown} of {CARDS.length}</span>
      </button>
      {open && (
        <div role="menu" aria-label="Show or hide cards" className="glass-menu menu-solid absolute left-0 top-full z-30 mt-2 flex w-60 flex-col gap-0.5 rounded-xl p-1.5">
          {CARDS.map(([id, title]) => {
            const on = !hidden.includes(id);
            return (
              <button
                key={id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => setHidden(on ? [...hidden, id] : hidden.filter((h) => h !== id))}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted-foreground/10"
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded border ${on ? "border-accent bg-accent text-on-accent" : "border-muted-foreground/40"}`}>
                  {on && <Icon name="check" size={11} />}
                </span>
                {title}
              </button>
            );
          })}
          {hidden.length > 0 && (
            <button type="button" onClick={() => setHidden([])} className="mt-1 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-accent hover:bg-muted-foreground/10">
              Show all cards
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const GAP = 24; // px between cards (gap-6)

// Cards in two columns, each placed in whichever column is shorter so far,
// using their measured heights. They're placed again when the set of cards
// changes (the Cards menu), when data changes their heights, or when the width
// changes, but never because a card was collapsed or expanded: nothing moves
// out from under the pointer. Narrow screens get one column in order.
function BalancedColumns({ cards }: { cards: { id: string; node: ReactNode }[] }) {
  const { prefs } = useChat();
  const heights = useRef(new Map<string, number>());
  const elements = useRef(new Map<Element, string>());
  const observer = useRef<ResizeObserver | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collapsed = prefs.collapsedSections.join("|");
  const collapsedRef = useRef(collapsed); // the collapse state the latest layout saw
  const latestCollapsed = useRef(collapsed);
  const order = useRef<string[]>([]);
  const [assign, setAssign] = useState<Record<string, number>>({});
  const [wide, setWide] = useState(false);

  useEffect(() => {
    latestCollapsed.current = collapsed;
    order.current = cards.map((c) => c.id);
  });

  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    const first = setTimeout(update, 0);
    query.addEventListener("change", update);
    return () => {
      clearTimeout(first);
      query.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const place = () => {
      const totals = [0, 0];
      const next: Record<string, number> = {};
      for (const id of order.current) {
        const col = totals[0] <= totals[1] ? 0 : 1;
        next[id] = col;
        totals[col] += (heights.current.get(id) ?? 0) + GAP;
      }
      setAssign((prev) => (order.current.every((id) => prev[id] === next[id]) && Object.keys(prev).length === order.current.length ? prev : next));
    };
    observer.current = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const id = elements.current.get(entry.target);
        if (id) heights.current.set(id, entry.contentRect.height);
      }
      if (latestCollapsed.current !== collapsedRef.current) {
        collapsedRef.current = latestCollapsed.current; // a card was collapsed or expanded: keep the layout
        return;
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(place, 120);
    });
    for (const el of elements.current.keys()) observer.current.observe(el);
    const first = setTimeout(place, 0);
    return () => {
      clearTimeout(first);
      if (timer.current) clearTimeout(timer.current);
      observer.current?.disconnect();
    };
  }, [cards.map((c) => c.id).join("|"), wide]); // eslint-disable-line react-hooks/exhaustive-deps

  const track = (id: string) => (el: HTMLDivElement | null) => {
    if (!el) return;
    for (const [known, knownId] of elements.current) if (knownId === id && known !== el) elements.current.delete(known);
    if (!elements.current.has(el)) {
      elements.current.set(el, id);
      observer.current?.observe(el);
    }
  };

  if (!wide) {
    return (
      <div className="flex flex-col gap-6">
        {cards.map((c) => (
          <div key={c.id}>{c.node}</div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 items-start gap-6">
      {[0, 1].map((col) => (
        <div key={col} className="flex flex-col gap-6">
          {cards
            .filter((c, i) => (assign[c.id] ?? i % 2) === col)
            .map((c) => (
              <div key={c.id} ref={track(c.id)} data-card={c.id}>
                {c.node}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

export function Insights() {
  const { conversations, prefs, setPref } = useChat();
  const [stats, setStats] = useState<Stats | null>(null);
  const [history, setHistory] = useState<Reading[]>([]);
  const [docs, setDocs] = useState<DocFile[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(`${API_URL}/stats`);
        if (!res.ok) throw new Error(String(res.status));
        const data: Stats = await res.json();
        if (cancelled) return;
        setStats(data);
        if (!failed(data.system)) {
          const reading = { cpu: data.system.cpu_percent, memory: data.system.memory_percent };
          setHistory((h) => [...h, reading].slice(-HISTORY));
        }
        setOffline(false);
        setFetchedAt(Date.now());
      } catch {
        if (!cancelled) setOffline(true);
      }
    }
    void load();
    fetchDocuments()
      .then((d) => !cancelled && setDocs(d))
      .catch(() => !cancelled && setDocs([]));
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // Filters for the cards built from saved chats; the Cards menu hides cards.
  const now = useNow();
  const [range, setRange] = useState<"all" | "today" | "7d" | "30d">("all");
  const [model, setModel] = useState("all");
  const [kind, setKind] = useState<"all" | "sourced" | "freeform">("all");
  const [chat, setChat] = useState("all");
  const filtered = range !== "all" || model !== "all" || kind !== "all" || chat !== "all";
  const since =
    range === "all" || now === 0 ? null : range === "today" ? new Date(now).setHours(0, 0, 0, 0) : now - (range === "7d" ? 7 : 30) * 86400000;
  const keep: Keep | undefined = filtered
    ? (v) => {
        if (since !== null && (!v.askedAt || v.askedAt < since)) return false;
        const m = v.reply?.role === "assistant" ? v.reply.meta : null;
        if (model !== "all" && (!m || `${m.provider}::${m.reportedModel ?? m.model}` !== model)) return false;
        if (kind !== "all" && (!m || !!m.freeform !== (kind === "freeform"))) return false;
        return true;
      }
    : undefined;
  const pool = chat === "all" ? conversations : conversations.filter((c) => c.id === chat);
  const everything = usageStats(conversations);
  const usage = usageStats(pool, keep);
  const answers = answerStats(pool, keep);
  const visible = (id: string) => !prefs.insightsHidden.includes(id);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-3">
            <h2 className="text-xl font-bold">Insights</h2>
            <CardsMenu hidden={prefs.insightsHidden} setHidden={(v) => setPref("insightsHidden", v)} />
          </div>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {offline
              ? `Can't reach the API at ${API_URL}${stats ? ", showing the last values" : ""}.`
              : fetchedAt
                ? "Live, refreshing every 5 seconds"
                : "Loading..."}
          </p>
        </div>
        <div className="well flex flex-col gap-2 rounded-2xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Icon name="filter" size={13} /> Filter
            </span>
            <FilterSelect label="Time" value={range} onChange={(v) => setRange(v as typeof range)} options={[["all", "All time"], ["today", "Today"], ["7d", "Last 7 days"], ["30d", "Last 30 days"]]} />
            <FilterSelect label="Model" value={model} onChange={setModel} options={[["all", "All models"], ...everything.models.map((m): [string, string] => [`${m.provider}::${m.model}`, m.model])]} />
            <FilterSelect label="Answers" value={kind} onChange={(v) => setKind(v as typeof kind)} options={[["all", "Sourced and Freeform"], ["sourced", "Sourced"], ["freeform", "Freeform"]]} />
            <FilterSelect label="Chat" value={chat} onChange={setChat} options={[["all", "All chats"], ...conversations.filter((c) => c.root).map((c): [string, string] => [c.id, c.title.length > 40 ? c.title.slice(0, 39) + "\u2026" : c.title])]} />
            {filtered && (
              <button type="button" onClick={() => { setRange("all"); setModel("all"); setKind("all"); setChat("all"); }} className="text-xs font-semibold text-accent">
                Clear filters
              </button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {filtered ? `Showing ${num(usage.answers)} of ${num(everything.answers)} answers. ` : ""}Filters apply to the cards built from your chats: Your usage, Model usage, Answer health, Modes, and Activity over time.
          </p>
        </div>
        <BalancedColumns
          cards={[
            { id: "ins-system", node: <SystemCard s={stats?.system} history={history} details={prefs.showSystemDetails} /> },
            { id: "ins-network", node: <NetworkSummary /> },
            { id: "ins-index", node: <IndexCard i={stats?.index} /> },
            { id: "ins-accel", node: <AcceleratorCard a={stats?.accelerators} fetchedAt={fetchedAt} details={prefs.showSystemDetails} /> },
            { id: "ins-usage", node: <UsageCard u={usage} filtered={filtered} /> },
            { id: "ins-library", node: <LibraryCard docs={docs} names={prefs.showDocNames} /> },
            { id: "ins-health", node: <HealthCard a={answers} filtered={filtered} /> },
            { id: "ins-models", node: <ModelChartCard u={usage} filtered={filtered} /> },
            { id: "ins-activity", node: <ActivityCard a={answers} show={prefs.showActivity} filtered={filtered} /> },
            { id: "ins-modes", node: <ModesCard a={answers} filtered={filtered} /> },
          ].filter((c) => visible(c.id))}
        />
      </div>
    </main>
  );
}
