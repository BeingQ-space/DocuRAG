"use client";

import { useEffect, useState, type ReactNode } from "react";
import { API_URL, PROVIDER_LABEL, useChat, type Conversation, type Turn } from "./chat-context";

// ---------- shapes returned by GET /stats ----------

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
};

type Stats = {
  system: SystemStats | Failed;
  accelerators: AcceleratorStats | Failed;
  index: IndexStats | Failed;
};

const POLL_MS = 5000;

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

// ---------- building blocks ----------

function Card({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="glass animate-fade-up rounded-2xl p-5 motion-reduce:animate-none">
      <h3 className="text-sm font-bold">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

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

function SystemCard({ s }: { s?: SystemStats | Failed }) {
  const subtitle =
    s && !failed(s) && s.in_docker
      ? "The Docker container running the API, not your Mac itself"
      : "The machine running the API";
  return (
    <Card title="System" subtitle={subtitle}>
      {!s ? (
        <Note>Loading...</Note>
      ) : failed(s) ? (
        <Note>Unavailable: {s.error}</Note>
      ) : (
        <>
          <Meter label="CPU" tone="usage" percent={s.cpu_percent} detail={`${s.cpu_percent.toFixed(0)}% of ${s.cpu_count} cores`} />
          <Meter
            tone="usage"
            label="Memory"
            percent={s.memory_percent}
            detail={`${formatBytes(s.memory_used)} of ${formatBytes(s.memory_total)}`}
          />
          <Meter
            tone="usage"
            label="Disk (data folder)"
            percent={s.disk_total ? (1 - s.disk_free / s.disk_total) * 100 : 0}
            detail={`${formatBytes(s.disk_free)} free of ${formatBytes(s.disk_total)}`}
          />
          <Rows
            rows={[
              ["API process memory", formatBytes(s.process_memory)],
              ["API uptime", formatDuration(s.uptime_seconds)],
              ["Python", s.python],
              ["Platform", s.platform],
            ]}
          />
        </>
      )}
    </Card>
  );
}

function unloadText(expiresAt: string | null, fetchedAt: number | null): string {
  if (!expiresAt || fetchedAt === null) return "";
  const minutes = Math.round((new Date(expiresAt).getTime() - fetchedAt) / 60000);
  if (minutes > 24 * 60) return "stays loaded";
  if (minutes <= 0) return "unloading now";
  return `unloads in ~${minutes} min`;
}

function AcceleratorCard({ a, fetchedAt }: { a?: AcceleratorStats | Failed; fetchedAt: number | null }) {
  return (
    <Card title="Models and acceleration" subtitle="What's loaded right now and where it runs">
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
                    {[m.parameter_size, m.quantization, unloadText(m.expires_at, fetchedAt)].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <Meter
                  label="In GPU memory"
                  percent={(m.gpu_share ?? 0) * 100}
                  detail={`${Math.round((m.gpu_share ?? 0) * 100)}% · ${formatBytes(m.size_vram)} of ${formatBytes(m.size)}`}
                />
              </div>
            ))
          )}
          <Rows rows={[["Embedding runtimes available", a.onnx_providers.join(", ") || "unknown"]]} />
          <p className="text-xs text-muted-foreground">{a.gpu_note}</p>
        </>
      )}
    </Card>
  );
}

function IndexCard({ i }: { i?: IndexStats | Failed }) {
  return (
    <Card title="Document index" subtitle="What's searchable, and how it's stored">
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
              ["PDFs in folder", i.pdfs_in_folder.toLocaleString()],
              ["Index size", formatBytes(i.index_bytes)],
            ]}
          />
          {i.pdfs_in_folder > i.files_indexed && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {i.pdfs_in_folder - i.files_indexed} PDF{i.pdfs_in_folder - i.files_indexed === 1 ? "" : "s"} in the folder
              {i.pdfs_in_folder - i.files_indexed === 1 ? " isn't" : " aren't"} indexed yet.
            </p>
          )}
          <Rows
            rows={[
              ["PDF folder size", formatBytes(i.pdf_bytes)],
              ["Embeddings", `${i.embedding_model} (${i.embedding_backend})`],
              [
                "Chunking",
                `${i.chunk_strategy === "sentences" ? "by sentence, " : ""}${i.chunk_size} characters, ${i.chunk_overlap} overlap${i.chunk_headers ? ", with headers" : ""}`,
              ],
              ["Collection", i.collection],
            ]}
          />
        </>
      )}
    </Card>
  );
}

function UsageCard({ u }: { u: Usage }) {
  return (
    <Card title="Your usage" subtitle="From the chats saved in this browser, every version included">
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
    </Card>
  );
}

// ---------- page ----------

export function Insights() {
  const { conversations } = useChat();
  const [stats, setStats] = useState<Stats | null>(null);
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
        setOffline(false);
        setFetchedAt(Date.now());
      } catch {
        if (!cancelled) setOffline(true);
      }
    }
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const usage = usageStats(conversations);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Insights</h2>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {offline
              ? `Can't reach the API at ${API_URL}${stats ? ", showing the last values" : ""}.`
              : fetchedAt
                ? `Updated ${new Date(fetchedAt).toLocaleTimeString()} · refreshes every 5s`
                : "Loading..."}
          </p>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <SystemCard s={stats?.system} />
          <AcceleratorCard a={stats?.accelerators} fetchedAt={fetchedAt} />
          <IndexCard i={stats?.index} />
          <UsageCard u={usage} />
        </div>
      </div>
    </main>
  );
}
