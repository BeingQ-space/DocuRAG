"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { API_URL } from "./chat-context";
import { Icon } from "./icons";
import { Panel, Popover, Segmented } from "./ui-controls";
import { fullLocation } from "./location";

type Overview = {
  collection: string;
  chunks: number;
  sources: { name: string; chunks: number }[];
  dimension: number | null;
  distance: string;
  embedding_model: string;
  embedding_backend: string;
};

type Chunk = { id: string; source: string; page: number | string; location?: string; text: string; chars: number };
type Hit = { rank: number; source: string; page: number | string; location?: string; text: string; distance: number };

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

// One stored passage: source and page chips, highlighted matches, and long
// text clamped to a few lines until expanded.
function ChunkCard({
  source,
  page,
  location,
  text,
  term,
  meta,
  rank,
  closeness,
}: {
  source: string;
  page: number | string;
  location?: string;
  text: string;
  term?: string;
  meta: ReactNode;
  rank?: number;
  closeness?: number; // 0-1, retrieval results only
}) {
  const [open, setOpen] = useState(false);
  const long = text.length > 360;
  return (
    <article className="well rounded-xl border-l-2 border-l-accent/60 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        {rank !== undefined && (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-on-accent">
            {rank}
          </span>
        )}
        <span className="flex min-w-0 max-w-[60%] items-center gap-1.5 rounded-full bg-muted-foreground/10 px-2.5 py-1 font-semibold" title={source}>
          <span className="flex-shrink-0 text-accent">
            <Icon name="file" size={13} />
          </span>
          <span className="truncate">{source}</span>
        </span>
        <span className="rounded-full bg-muted-foreground/10 px-2 py-1 tabular-nums text-muted-foreground">{fullLocation({ page, location })}</span>
        <span className="ml-auto flex items-center gap-2 text-muted-foreground">
          {closeness !== undefined && (
            <span className="h-1.5 w-20 rounded-full bg-muted-foreground/15" aria-hidden="true">
              <span className="block h-1.5 rounded-full bg-accent" style={{ width: `${Math.round(closeness * 100)}%` }} />
            </span>
          )}
          {meta}
        </span>
      </div>
      <p className={`whitespace-pre-wrap text-sm leading-relaxed ${long && !open ? "line-clamp-4" : ""}`}>
        <Highlight text={text} term={term ?? ""} />
      </p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-1.5 text-xs font-semibold text-accent">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </article>
  );
}

function Browse({ overview, source, setSource }: { overview: Overview | null; source: string; setSource: (s: string) => void }) {
  const [filter, setFilter] = useState("");
  const [applied, setApplied] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ total: number; chunks: Chunk[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSource, setLastSource] = useState(source);
  if (source !== lastSource) {
    // the document filter changed (from the list beside): back to the first page
    setLastSource(source);
    setOffset(0);
  }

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
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.floor(offset / PAGE_SIZE) + 1;
  const pager = "flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-accent/10 hover:text-accent disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="db-source" className="sr-only">
          Document
        </label>
        <select id="db-source" value={source} onChange={(e) => setSource(e.target.value)} className="well max-w-xs rounded-lg px-3 py-2 text-sm">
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
          className="well min-w-48 flex-1 rounded-lg px-3 py-2 text-sm"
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
                : `${(offset + 1).toLocaleString()}–${Math.min(offset + PAGE_SIZE, total).toLocaleString()} of ${total.toLocaleString()} chunks`}
        </span>
        {total > PAGE_SIZE && (
          <span className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className={pager}>
              <span className="rotate-90">
                <Icon name="chevron" size={14} />
              </span>
            </button>
            <span className="tabular-nums">
              Page {current} of {pages}
            </span>
            <button type="button" aria-label="Next page" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className={pager}>
              <span className="-rotate-90">
                <Icon name="chevron" size={14} />
              </span>
            </button>
          </span>
        )}
      </div>

      {page?.chunks.map((c) => (
        <ChunkCard
          key={c.id}
          source={c.source}
          page={c.page}
          location={c.location}
          text={c.text}
          term={applied}
          meta={
            <span className="tabular-nums" title={`Chunk id ${c.id}`}>
              {c.chars} chars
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

  // Closeness relative to these results: the best match fills the bar.
  const ds = (hits ?? []).map((h) => h.distance);
  const lo = Math.min(...ds), hi = Math.max(...ds);
  const closeness = (d: number) => (hi > lo ? 0.25 + 0.75 * ((hi - d) / (hi - lo)) : 1);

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
          className="well min-w-64 flex-1 rounded-lg px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Results
          <input
            type="number"
            min={1}
            max={20}
            value={k}
            onChange={(e) => setK(Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
            className="well w-16 rounded-lg px-2 py-1.5 text-right text-foreground"
          />
        </label>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-on-accent transition active:scale-95 disabled:opacity-50"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>
      <p className="text-xs text-muted-foreground">
        The same search single-pass chat runs for a question. The bar shows closeness among these results; lower distance is
        a closer match.
      </p>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {hits?.length === 0 && <p className="text-sm text-muted-foreground">No results.</p>}
      {hits?.map((h) => (
        <ChunkCard
          key={`${h.rank}-${h.source}-${h.page}`}
          rank={h.rank}
          source={h.source}
          page={h.page}
          location={h.location}
          text={h.text}
          closeness={closeness(h.distance)}
          meta={
            <span className="tabular-nums" title="Distance from the question (lower is closer)">
              {h.distance.toFixed(3)}
            </span>
          }
        />
      ))}
    </div>
  );
}

export function Database() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"browse" | "search">("browse");
  const [source, setSource] = useState("");
  const [docQuery, setDocQuery] = useState("");
  const [docSort, setDocSort] = useState<"most" | "fewest" | "az" | "za">("most");

  useEffect(() => {
    let cancelled = false;
    getJson<Overview>("/database")
      .then((o) => !cancelled && setOverview(o))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const tiles: [string, string, string][] = overview
    ? [
        ["database", "Chunks", overview.chunks.toLocaleString()],
        ["library", "Documents", String(overview.sources.length)],
        ["chip", "Vector size", overview.dimension ? `${overview.dimension}` : "–"],
        ["activity", "Distance", overview.distance === "l2" ? "L2 (squared)" : overview.distance],
      ]
    : [];
  const max = Math.max(1, ...(overview?.sources ?? []).map((s) => s.chunks));
  const docs = (overview?.sources ?? [])
    .filter((s) => s.name.toLowerCase().includes(docQuery.trim().toLowerCase()))
    .sort((a, b) =>
      docSort === "most" ? b.chunks - a.chunks : docSort === "fewest" ? a.chunks - b.chunks : docSort === "az" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)
    );
  const SORTS: [typeof docSort, string][] = [
    ["most", "Most chunks"],
    ["fewest", "Fewest chunks"],
    ["az", "Name, A to Z"],
    ["za", "Name, Z to A"],
  ];

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Database</h2>
          <p className="text-xs text-muted-foreground">
            {error ? error : overview ? `${overview.embedding_model} (${overview.embedding_backend})` : "Loading..."}
          </p>
        </div>

        {overview && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map(([icon, label, value]) => (
              <div key={label} className="glass flex items-center gap-3 rounded-xl px-4 py-3">
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                  <Icon name={icon} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">{label}</span>
                  <span className="block truncate text-lg font-bold tabular-nums">{value}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Panel
            id="db-docs"
            title="Documents"
            icon="library"
            count={overview?.sources.length}
            subtitle={docQuery.trim() ? `Showing ${docs.length} of ${overview?.sources.length ?? 0}` : "Indexed files; click one to browse its chunks"}
            actions={
              <>
                <Popover icon="filter" label="Filter documents" active={docQuery.trim() !== ""}>
                  {() => (
                    <div className="flex flex-col gap-2">
                      <input
                        type="search"
                        value={docQuery}
                        onChange={(e) => setDocQuery(e.target.value)}
                        placeholder="Name contains..."
                        aria-label="Filter documents by name"
                        className="well w-full rounded-lg px-2.5 py-1.5 text-sm"
                      />
                      {docQuery && (
                        <button type="button" onClick={() => setDocQuery("")} className="self-start text-xs font-semibold text-accent">
                          Clear filter
                        </button>
                      )}
                    </div>
                  )}
                </Popover>
                <Popover icon="sort" label="Sort documents" active={docSort !== "most"}>
                  {(close) => (
                    <div className="flex flex-col gap-1">
                      {SORTS.map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={docSort === k}
                          onClick={() => {
                            setDocSort(k);
                            close();
                          }}
                          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-semibold transition-colors hover:bg-accent/10 ${docSort === k ? "text-accent" : ""}`}
                        >
                          {label}
                          {docSort === k && <Icon name="check" size={14} />}
                        </button>
                      ))}
                    </div>
                  )}
                </Popover>
              </>
            }
          >
            {!overview ? (
              <p className="text-sm text-muted-foreground">{error ?? "Loading..."}</p>
            ) : overview.sources.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing is indexed yet.</p>
            ) : docs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No documents match.{" "}
                <button type="button" onClick={() => setDocQuery("")} className="font-semibold text-accent">
                  Clear filter
                </button>
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {docs.map((s) => (
                  <li key={s.name}>
                    <button
                      type="button"
                      aria-pressed={source === s.name}
                      onClick={() => {
                        setMode("browse");
                        setSource(source === s.name ? "" : s.name);
                      }}
                      className={`w-full rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${source === s.name ? "bg-accent/15" : "hover:bg-muted-foreground/10"}`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold" title={s.name}>
                          {s.name}
                        </span>
                        <span className="flex-shrink-0 tabular-nums text-muted-foreground">{s.chunks.toLocaleString()}</span>
                      </span>
                      <span className="mt-1.5 block h-1.5 rounded-full bg-muted-foreground/10">
                        <span className="block h-1.5 rounded-full bg-accent" style={{ width: `${(s.chunks / max) * 100}%` }} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            id="db-explore"
            title={mode === "browse" ? "Browse chunks" : "Test retrieval"}
            icon={mode === "browse" ? "list" : "chart"}
            subtitle={mode === "browse" ? "Every stored passage, by document or text" : "What search returns for a question"}
            actions={
              <Segmented
                label="Database view"
                value={mode}
                options={[
                  { value: "browse", label: "Browse" },
                  { value: "search", label: "Test retrieval" },
                ]}
                onChange={setMode}
              />
            }
          >
            {mode === "browse" ? <Browse overview={overview} source={source} setSource={setSource} /> : <TestRetrieval />}
          </Panel>
        </div>
      </div>
    </main>
  );
}
