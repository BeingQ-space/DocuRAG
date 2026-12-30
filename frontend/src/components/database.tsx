"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { API_URL } from "./chat-context";

type Overview = {
  collection: string;
  chunks: number;
  sources: { name: string; chunks: number }[];
  dimension: number | null;
  distance: string;
  embedding_model: string;
  embedding_backend: string;
};

type Chunk = { id: string; source: string; page: number | string; text: string; chars: number };
type Hit = { rank: number; source: string; page: number | string; text: string; distance: number };

const PAGE_SIZE = 20;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) {
    let detail = `Request failed (${res.status}).`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      // body wasn't JSON
    }
    throw new Error(detail);
  }
  return res.json();
}

// Marks every case-insensitive occurrence of `term` in `text`.
function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const lower = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded bg-accent/30 px-0.5 text-foreground">
        {text.slice(at, at + needle.length)}
      </mark>
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

function ChunkCard({ head, text, term, extra }: { head: string; text: string; term?: string; extra?: ReactNode }) {
  return (
    <article className="glass animate-fade-up rounded-xl p-4 motion-reduce:animate-none">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{head}</span>
        {extra}
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">
        <Highlight text={text} term={term ?? ""} />
      </p>
    </article>
  );
}

function Browse({ overview }: { overview: Overview | null }) {
  const [source, setSource] = useState("");
  const [filter, setFilter] = useState("");
  const [applied, setApplied] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ total: number; chunks: Chunk[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Wait for a pause in typing before filtering.
  useEffect(() => {
    const timer = setTimeout(() => {
      setApplied(filter.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [filter]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE) });
    if (source) params.set("source", source);
    if (applied) params.set("q", applied);
    getJson<{ total: number; chunks: Chunk[] }>(`/chunks?${params}`)
      .then((p) => {
        if (cancelled) return;
        setPage(p);
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [source, applied, offset]);

  const total = page?.total ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="db-source" className="sr-only">
          Document
        </label>
        <select
          id="db-source"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setOffset(0);
          }}
          className="glass max-w-xs rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All documents ({overview?.chunks.toLocaleString() ?? "…"} chunks)</option>
          {overview?.sources.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name} ({s.chunks})
            </option>
          ))}
        </select>
        <label htmlFor="db-filter" className="sr-only">
          Filter chunks by text
        </label>
        <input
          id="db-filter"
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by text..."
          className="glass min-w-48 flex-1 rounded-lg px-3 py-2 text-sm outline-none"
        />
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground" aria-live="polite">
        <span>
          {error
            ? error
            : !page
              ? "Loading..."
              : total === 0
                ? "No chunks match."
                : `Showing ${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total.toLocaleString()}`}
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            className="rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 hover:text-accent disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={offset + PAGE_SIZE >= total}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            className="rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 hover:text-accent disabled:opacity-40"
          >
            Next
          </button>
        </span>
      </div>

      {page?.chunks.map((c) => (
        <ChunkCard
          key={c.id}
          head={`${c.source} · page ${c.page}`}
          text={c.text}
          term={applied}
          extra={
            <span>
              {c.chars} chars · <span className="font-mono">{c.id.slice(0, 8)}</span>
            </span>
          }
        />
      ))}
    </div>
  );
}

function TestRetrieval() {
  const [query, setQuery] = useState("");
  const [k, setK] = useState(5);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: query.trim(), k: String(k) });
      setHits((await getJson<{ results: Hit[] }>(`/search?${params}`)).results);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={search} className="flex flex-wrap items-center gap-3">
        <label htmlFor="db-query" className="sr-only">
          Search text
        </label>
        <input
          id="db-query"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type a question to see what retrieval finds..."
          className="glass min-w-64 flex-1 rounded-lg px-3 py-2 text-sm outline-none"
        />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Results
          <input
            type="number"
            min={1}
            max={20}
            value={k}
            onChange={(e) => setK(Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
            className="glass w-16 rounded-lg px-2 py-1.5 text-right text-foreground"
          />
        </label>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-white transition active:scale-95 disabled:opacity-50 dark:text-[#0B1220]"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>
      <p className="text-xs text-muted-foreground">
        This is the same search single-pass chat runs for a question (before any follow-up rewrite). Agentic mode may
        search with different wording. Lower distance means a closer match.
      </p>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {hits?.length === 0 && <p className="text-sm text-muted-foreground">No results.</p>}
      {hits?.map((h) => (
        <ChunkCard
          key={`${h.rank}-${h.source}-${h.page}`}
          head={`#${h.rank} · ${h.source} · page ${h.page}`}
          text={h.text}
          extra={<span className="tabular-nums">distance {h.distance.toFixed(4)}</span>}
        />
      ))}
    </div>
  );
}

export function Database() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"browse" | "search">("browse");

  useEffect(() => {
    let cancelled = false;
    getJson<Overview>("/database")
      .then((o) => !cancelled && setOverview(o))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const seg = "rounded-lg px-3.5 py-2 text-sm font-bold transition-colors duration-200";
  const on = "bg-accent text-white dark:text-[#0B1220]";

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Database</h2>
          <p className="text-xs text-muted-foreground">
            {error
              ? error
              : overview
                ? `${overview.collection} · ${overview.embedding_model} (${overview.embedding_backend})`
                : "Loading..."}
          </p>
        </div>

        {overview && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ["Chunks", overview.chunks.toLocaleString()],
                ["Documents", String(overview.sources.length)],
                ["Vector size", overview.dimension ? `${overview.dimension} numbers` : "–"],
                ["Distance", overview.distance === "l2" ? "L2 (squared)" : overview.distance],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="glass rounded-xl px-3 py-2.5">
                <p className="text-xs text-muted-foreground">{k}</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">{v}</p>
              </div>
            ))}
          </div>
        )}

        <div role="group" aria-label="Database view" className="glass inline-flex w-fit rounded-xl p-0.5">
          <button
            type="button"
            aria-pressed={mode === "browse"}
            onClick={() => setMode("browse")}
            className={`${seg} ${mode === "browse" ? on : "font-semibold text-muted-foreground"}`}
          >
            Browse chunks
          </button>
          <button
            type="button"
            aria-pressed={mode === "search"}
            onClick={() => setMode("search")}
            className={`${seg} ${mode === "search" ? on : "font-semibold text-muted-foreground"}`}
          >
            Test retrieval
          </button>
        </div>

        {mode === "browse" ? <Browse overview={overview} /> : <TestRetrieval />}
      </div>
    </main>
  );
}
