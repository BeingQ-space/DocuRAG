"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Panel } from "./ui-controls";
import { BarList, Columns, Donut, SplitBar, Sparkline } from "./charts";
import { fetchDocuments, type DocFile } from "./documents-api";
import { useNow } from "./time-ago";
import { API_URL, PROVIDER_LABEL, useChat, type Conversation, type Turn } from "./chat-context";
import { NetworkCard } from "./network";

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
  return `${i === 0 || v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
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
export function usageStats(conversations: Conversation[]): Usage {
  const totals = { chats: 0, questions: 0, answers: 0, errors: 0, inputTokens: 0, outputTokens: 0 };
  const rows = new Map<string, { usage: ModelUsage; totalMs: number }>();

  function walk(turn: Turn | null) {
    if (!turn) return;
    for (const v of turn.versions) {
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
    if (c.root) totals.chats++;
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

export function answerStats(conversations: Conversation[]): AnswerStats {
  const out: AnswerStats = { sourced: 0, freeform: 0, singlePass: 0, agentic: 0, searched: 0, noSearch: 0, supported: 0, flagged: 0, uncitedAnswers: 0, askedAt: [] };
  function walk(turn: Turn | null) {
    if (!turn) return;
    for (const v of turn.versions) {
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
              ["Chunks", i.chunks.toLocaleString()],
              ["Files indexed", i.files_indexed.toLocaleString()],
              ["Files in folder", i.pdfs_in_folder.toLocaleString()],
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

function UsageCard({ u }: { u: Usage }) {
  return (
    <Panel id="ins-usage" title="Your usage" icon="chart" subtitle="From the chats saved in this browser, every version included">
      <Tiles
        items={[
          ["Chats", u.chats.toLocaleString()],
          ["Questions", u.questions.toLocaleString()],
          ["Answers", u.answers.toLocaleString()],
          ["Tokens", (u.inputTokens + u.outputTokens).toLocaleString()],
        ]}
      />
      {u.models.length === 0 ? (
        <Note>No answers yet. Ask something in Chat.</Note>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-semibold">Model</th>
                <th className="pb-2 text-right font-semibold">Answers</th>
                <th className="pb-2 text-right font-semibold">Tokens in / out</th>
                <th className="pb-2 text-right font-semibold">Avg time</th>
                <th className="pb-2 text-right font-semibold">Cold loads</th>
              </tr>
            </thead>
            <tbody>
              {u.models.map((m) => (
                <tr key={`${m.provider}-${m.model}`} className="border-t border-muted-foreground/15">
                  <td className="py-2">
                    <span className="font-semibold">{m.model}</span>
                    <span className="block text-xs text-muted-foreground">{PROVIDER_LABEL[m.provider] ?? m.provider}</span>
                  </td>
                  <td className="py-2 text-right tabular-nums">{m.answers}</td>
                  <td className="py-2 text-right tabular-nums">
                    {m.inputTokens.toLocaleString()} / {m.outputTokens.toLocaleString()}
                  </td>
                  <td className="py-2 text-right tabular-nums">{m.avgSeconds.toFixed(1)}s</td>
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

function ModelChartCard({ u }: { u: Usage }) {
  return (
    <Panel id="ins-models" title="Model usage" icon="pie" subtitle="Answers per model, and how long each takes on average">
      {u.models.length === 0 ? (
        <Note>No answers yet.</Note>
      ) : (
        <>
          <Donut label="Answers per model" parts={u.models.map((m) => ({ label: m.model, value: m.answers }))} />
          <BarList label="Average time per answer" items={u.models.map((m) => ({ label: m.model, value: m.avgSeconds }))} format={(v) => `${v.toFixed(1)} s`} />
        </>
      )}
    </Panel>
  );
}

function HealthCard({ a }: { a: AnswerStats }) {
  const checked = a.supported + a.flagged;
  return (
    <Panel id="ins-health" title="Answer health" icon="heart" subtitle="How well cited sentences match their passages">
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
              ["Cited sentences checked", checked.toLocaleString()],
              ["Answers with uncited statements", a.uncitedAnswers.toLocaleString()],
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function ModesCard({ a }: { a: AnswerStats }) {
  const total = a.sourced + a.freeform;
  return (
    <Panel id="ins-modes" title="Modes" icon="answers" subtitle="Where answers came from and how they were found">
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
  const label = (d: DocFile, i: number) => (names ? d.name : `Document ${i + 1}`);
  const indexed = (docs ?? []).filter((d) => d.chunks > 0).sort((a, b) => b.chunks - a.chunks);
  const shown = indexed.slice(0, 8);
  const all = docs ?? [];
  return (
    <Panel id="ins-library" title="Library" icon="library" subtitle={names ? "Chunks per document and the kinds of files" : "Chunks per document (names hidden in Settings, Privacy)"}>
      {!docs ? (
        <Note>Loading...</Note>
      ) : all.length === 0 ? (
        <Note>No files yet.</Note>
      ) : (
        <>
          <BarList label="Chunks per document" items={shown.map((d, i) => ({ label: label(d, i), value: d.chunks }))} />
          {indexed.length > shown.length && <Note>Showing the 8 largest of {indexed.length} indexed files.</Note>}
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
              ["Password-protected", all.filter((d) => d.password_protected).length.toLocaleString()],
              ["Need attention", all.filter((d) => d.status !== "indexed").length.toLocaleString()],
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function ActivityCard({ a, show }: { a: AnswerStats; show: boolean }) {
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
        title: day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
        value: a.askedAt.filter((t) => t >= day.getTime() && t < next.getTime()).length,
      });
    }
  }
  return (
    <Panel id="ins-activity" title="Activity over time" icon="activity" subtitle="Questions per day, last 14 days (in this browser's time zone)">
      {now ? <Columns label="Questions per day" items={days} /> : <Note>Loading...</Note>}
    </Panel>
  );
}

export function Insights() {
  const { conversations, prefs } = useChat();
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

  const usage = usageStats(conversations);
  const answers = answerStats(conversations);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Insights</h2>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {offline
              ? `Can't reach the API at ${API_URL}${stats ? ", showing the last values" : ""}.`
              : fetchedAt
                ? "Live, refreshing every 5 seconds"
                : "Loading..."}
          </p>
        </div>
        {/* Two independent columns: each card keeps its natural height and collapses
            fully, and cards never jump between columns when others collapse. */}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <SystemCard s={stats?.system} history={history} details={prefs.showSystemDetails} />
            <IndexCard i={stats?.index} />
            <UsageCard u={usage} />
            <HealthCard a={answers} />
            <ActivityCard a={answers} show={prefs.showActivity} />
          </div>
          <div className="flex flex-col gap-6">
            <NetworkCard />
            <AcceleratorCard a={stats?.accelerators} fetchedAt={fetchedAt} details={prefs.showSystemDetails} />
            <LibraryCard docs={docs} names={prefs.showDocNames} />
            <ModelChartCard u={usage} />
            <ModesCard a={answers} />
          </div>
        </div>
      </div>
    </main>
  );
}
