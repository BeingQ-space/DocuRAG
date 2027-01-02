"use client";

import { num } from "./locale";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { checkDocuments, deleteDocument, describeConflict, DOCUMENT_ACCEPT, fetchDocuments, indexNow, protectDocument, protectedCopy, unlockDocument, uploadPdfs, type Conflict, type ConflictChoice, type DocFile, type DocStatus, type UploadResult } from "./documents-api";
import { Collections } from "./collections";
import { useChat } from "./chat-context";
import { Panel, Popover, Segmented, useDisarm } from "./ui-controls";
import { formatWhen } from "./dates";
import { useNow } from "./time-ago";
import { formatBytes } from "./insights";

const STATUS: Record<DocStatus, { label: string; tone: string }> = {
  indexed: { label: "Indexed", tone: "bg-accent/15 text-accent" },
  changed: { label: "Changed since indexing", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  not_indexed: { label: "Not indexed", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  locked: { label: "Needs password", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  missing: { label: "File missing, still searchable", tone: "bg-red-500/15 text-red-500" },
};

const RESULT_TONE: Record<UploadResult["status"], string> = {
  indexed: "text-accent",
  failed: "text-amber-600 dark:text-amber-400",
  rejected: "text-red-500",
  locked: "text-amber-600 dark:text-amber-400",
};

// Small labels after a file's name.
function Badges({ f }: { f: DocFile }) {
  const badge = "rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground";
  return (
    <span className="ml-2 inline-flex flex-shrink-0 gap-1 align-middle">
      {f.kind === "image" && <span className={badge}>Image</span>}
      {f.kind === "text" && <span className={badge}>{/\.(md|markdown)$/i.test(f.name) ? "Markdown" : "Text"}</span>}
      {f.kind === "web" && <span className={badge}>Web page</span>}
      {f.kind === "word" && <span className={badge}>Word</span>}
      {f.ocr && <span className={badge} title="Some or all of the text was read with OCR">OCR</span>}
      {f.password_protected && <span className={badge}>Protected</span>}
    </span>
  );
}

type SortKey = "name" | "size" | "chunks" | "status" | "added" | "indexed" | "modified";
type Filters = { query: string; kind: "all" | "pdf" | "image" | "text"; status: "all" | "ready" | "attention" | "locked"; ocr: boolean; locked: boolean };
const NO_FILTERS: Filters = { query: "", kind: "all", status: "all", ocr: false, locked: false };
const STATUS_ORDER: Record<DocStatus, number> = { locked: 0, missing: 1, changed: 2, not_indexed: 3, indexed: 4 };
const SORT_LABELS: [SortKey, string][] = [
  ["name", "Name"],
  ["size", "Size"],
  ["chunks", "Chunks"],
  ["status", "Status"],
  ["added", "Date added"],
  ["indexed", "Last indexed"],
  ["modified", "Last modified"],
];

function matches(f: DocFile, q: Filters): boolean {
  if (q.query && !f.name.toLowerCase().includes(q.query.toLowerCase())) return false;
  // "Text and documents" covers text, Markdown, web pages, and Word files.
  if (q.kind !== "all" && (q.kind === "text" ? !["text", "web", "word"].includes(f.kind) : f.kind !== q.kind)) return false;
  if (q.status === "ready" && f.status !== "indexed") return false;
  if (q.status === "locked" && f.status !== "locked") return false;
  if (q.status === "attention" && !["changed", "not_indexed", "missing"].includes(f.status)) return false;
  if (q.ocr && !f.ocr) return false;
  if (q.locked && !f.password_protected) return false;
  return true;
}

function sortValue(f: DocFile, key: SortKey): string | number {
  if (key === "name") return f.name.toLowerCase();
  if (key === "size") return f.size ?? -1;
  if (key === "chunks") return f.chunks;
  if (key === "status") return STATUS_ORDER[f.status];
  const iso = key === "added" ? f.added_at : key === "indexed" ? f.indexed_at : f.modified_at;
  return iso ? Date.parse(iso) : -1;
}

// The inline form under a file row: a protected copy to download, or protecting
// the stored file itself. Passwords live only in this form's state and are
// cleared after each attempt.
function ProtectForm({
  file,
  busy,
  onCopy,
  onProtect,
  onClose,
}: {
  file: DocFile;
  busy: boolean;
  onCopy: (password: string, current: string) => Promise<void>;
  onProtect: (password: string, current: string) => Promise<void>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"copy" | "library">("copy");
  const [password, setPassword] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [current, setCurrent] = useState("");
  const [armed, setArmed] = useState(false);
  useDisarm(armed, () => setArmed(false));
  const needsCurrent = file.password_protected || file.status === "locked";
  const mismatch = confirmPw !== "" && password !== confirmPw;
  const ready = password !== "" && password === confirmPw && (!needsCurrent || current !== "");
  const image = file.kind === "image";
  const id = (k: string) => `protect-${k}-${file.name}`;

  async function submit() {
    if (mode === "library" && !armed) {
      setArmed(true);
      return;
    }
    const pw = password, cur = current;
    setPassword("");
    setConfirmPw("");
    setCurrent("");
    setArmed(false);
    await (mode === "copy" ? onCopy(pw, cur) : onProtect(pw, cur));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-3 rounded-xl border border-muted-foreground/15 p-4 text-sm"
      aria-label={`Password-protect ${file.name}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="What to protect"
          value={mode}
          options={[
            { value: "copy", label: "Download a protected copy" },
            { value: "library", label: "Protect in library" },
          ]}
          onChange={(v) => {
            setMode(v);
            setArmed(false);
          }}
        />
        <button type="button" onClick={onClose} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
          Cancel
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === "copy"
          ? `You get an encrypted PDF${image ? " of this image" : ""} that opens only with the password. Your library doesn't change.`
          : `The stored file becomes a password-protected PDF${image ? ` named ${file.name}.pdf` : ""}. What's already indexed stays searchable, but the index itself isn't encrypted, and after a full rebuild you'll need to unlock the file. DocuRAG keeps no unprotected copy: if you forget the password, keep your own original.`}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {needsCurrent && (
          <label htmlFor={id("current")} className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-xs text-muted-foreground">Current password (this PDF already has one)</span>
            <input id={id("current")} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className="well rounded-lg px-2.5 py-1.5" />
          </label>
        )}
        <label htmlFor={id("new")} className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{needsCurrent ? "New password" : "Password"}</span>
          <input id={id("new")} type="password" autoComplete="new-password" maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} className="well rounded-lg px-2.5 py-1.5" />
        </label>
        <label htmlFor={id("confirm")} className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Confirm password</span>
          <input
            id={id("confirm")}
            type="password"
            autoComplete="new-password"
            maxLength={128}
            value={confirmPw}
            onChange={(e) => setConfirmPw(e.target.value)}
            aria-invalid={mismatch}
            className={`well rounded-lg px-2.5 py-1.5 ${mismatch ? "ring-1 ring-red-500" : ""}`}
          />
        </label>
      </div>
      {mismatch && <p className="text-xs text-red-500">The passwords don&apos;t match.</p>}
      <button
        type="submit"
        data-armed={armed || undefined}
        disabled={busy || !ready}
        className={`self-start rounded-lg px-3.5 py-2 text-sm font-semibold transition active:scale-95 disabled:opacity-50 ${
          armed ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-accent text-on-accent"
        }`}
      >
        {mode === "copy" ? "Download protected copy" : armed ? "Click again to protect the stored file" : "Protect the stored file"}
      </button>
    </form>
  );
}

export function Documents() {
  const { prefs } = useChat();
  const now = useNow();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "name", dir: "asc" });
  const [files, setFiles] = useState<DocFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<UploadResult[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  useDisarm(confirm !== null, () => setConfirm(null));
  const [unlocking, setUnlocking] = useState<string | null>(null);
  const [protecting, setProtecting] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const withDates = prefs.showFileDates;
  useEffect(() => {
    let cancelled = false;
    fetchDocuments(withDates)
      .then((f) => !cancelled && setFiles(f))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [withDates]);

  // After any change, reload the list (with dates when they're shown).
  const refresh = async () => setFiles(await fetchDocuments(withDates));

  const filtered = filters.query !== "" || filters.kind !== "all" || filters.status !== "all" || filters.ocr || filters.locked;
  const sortKey: SortKey = !withDates && ["added", "indexed", "modified"].includes(sort.key) ? "name" : sort.key;
  const visible = useMemo(() => {
    const list = (files ?? []).filter((f) => matches(f, filters));
    const dir = sort.dir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      const x = sortValue(a, sortKey), y = sortValue(b, sortKey);
      return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * dir;
    });
  }, [files, filters, sortKey, sort.dir]);

  async function run(label: string, task: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  // Files already in the library wait here for a choice before anything is sent.
  const [asking, setAsking] = useState<{ files: File[]; conflicts: Map<string, Conflict>; choices: Record<string, ConflictChoice> } | null>(null);

  async function upload(list: File[]) {
    if (list.length === 0) return;
    let conflicts = new Map<string, Conflict>();
    try {
      conflicts = await checkDocuments(list);
    } catch {
      // can't check: upload as before (a file of the same name is replaced)
    }
    if (conflicts.size > 0) {
      setAsking({ files: list, conflicts, choices: {} });
      return;
    }
    send(list);
  }

  // After the choices: skipped files stay out, copies get their free name.
  function finishAsking() {
    if (!asking) return;
    const list = asking.files
      .filter((f) => !asking.conflicts.has(f.name) || (asking.choices[f.name] ?? "skip") !== "skip")
      .map((f) => {
        const c = asking.conflicts.get(f.name);
        return c && asking.choices[f.name] === "copy" && c.exists ? new File([f], c.copyName, { type: f.type }) : f;
      });
    setAsking(null);
    send(list);
  }

  function send(list: File[]) {
    if (list.length === 0) return;
    setResults(null);
    const strip = prefs.stripMetadata;
    void run(`${strip ? "Removing metadata, then indexing" : "Uploading and indexing"} ${list.length} file${list.length === 1 ? "" : "s"}... big files take a while`, async () => {
      const r = await uploadPdfs(list, { stripMetadata: strip });
      if (withDates) await refresh();
      else setFiles(r.files);
      setResults(r.results);
    });
  }

  // The password goes to the API once and is cleared right after.
  function unlock(name: string) {
    const secret = password;
    setPassword("");
    void run(`Unlocking ${name}...`, async () => {
      await unlockDocument(name, secret);
      await refresh();
    });
  }

  async function downloadCopy(name: string, password: string, current: string) {
    await run(`Making a protected copy of ${name}...`, async () => {
      const blob = await protectedCopy(name, password, current);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.replace(/\.[^.]+$/, "")} (protected).pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setProtecting(null);
      setNotice(`Downloaded a protected copy of ${name}.`);
    });
  }

  async function protectStored(name: string, password: string, current: string) {
    await run(`Protecting ${name}...`, async () => {
      const r = await protectDocument(name, password, current);
      await refresh();
      setProtecting(null);
      setNotice(r.name === name ? `${name} is now password-protected.` : `${name} is now ${r.name}, password-protected.`);
    });
  }

  function remove(name: string) {
    if (confirm !== name) {
      setConfirm(name);
      setTimeout(() => setConfirm((c) => (c === name ? null : c)), 3000);
      return;
    }
    setConfirm(null);
    void run(`Removing ${name}...`, async () => {
      await deleteDocument(name);
      await refresh();
    });
  }

  const pending = files?.filter((f) => f.status === "not_indexed" || f.status === "changed").length ?? 0;
  const totalChunks = files?.reduce((n, f) => n + f.chunks, 0) ?? 0;

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Documents</h2>
          {files && (
            <p className="text-xs text-muted-foreground">
              {files.length} file{files.length === 1 ? "" : "s"}, {num(totalChunks)} chunks searchable
            </p>
          )}
        </div>

        <Panel id="add" title="Add files" icon="upload">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              upload([...e.dataTransfer.files]);
            }}
            className={`flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition-colors duration-200 ${
              dragging ? "border-accent bg-accent/10" : "border-muted-foreground/30"
            }`}
          >
            <p className="font-semibold">Drop PDFs, images, text, web pages, or Word files here</p>
            <p className="text-sm text-muted-foreground">or</p>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => inputRef.current?.click()}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-on-accent transition active:scale-95 disabled:opacity-50"
            >
              Choose files
            </button>
            <input
              ref={inputRef}
              type="file"
              accept={DOCUMENT_ACCEPT}
              multiple
              aria-label="Choose PDFs to upload"
              className="hidden"
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = ""; // allow picking the same file again
                upload(list);
              }}
            />
            <p className="max-w-md text-xs text-muted-foreground">
              PDFs, images (PNG, JPG, TIFF, WebP, BMP), text or Markdown (TXT, MD), web pages (HTML), and Word files (DOCX), up
              to 100 MB each. Scanned pages and images are read with offline OCR. A file with the same name is replaced and re-indexed.
            </p>
          </div>
        </Panel>

        {(busy || error || results || notice || asking) && (
          <div aria-live="polite" className="glass animate-fade-up rounded-2xl p-4 text-sm motion-reduce:animate-none">
            {busy && <p className="animate-pulse text-muted-foreground motion-reduce:animate-none">{busy}</p>}
            {!busy && notice && <p className="text-accent">{notice}</p>}
            {error && <p className="text-red-500">{error}</p>}
            {asking && (
              <div role="dialog" aria-label="Files already in your library" className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="font-semibold">
                  {asking.conflicts.size === 1 ? "A file is" : `${asking.conflicts.size} files are`} already in your library. What should happen?
                </p>
                {[...asking.conflicts.entries()].map(([name, c]) => {
                  const options: [ConflictChoice, string][] = [
                    ...(c.exists ? ([["replace", "Replace"]] as [ConflictChoice, string][]) : []),
                    ["copy", c.exists ? `Keep both (as ${c.copyName})` : "Add anyway"],
                    ["skip", "Skip"],
                  ];
                  const picked = asking.choices[name] ?? "skip";
                  return (
                    <div key={name} className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="mr-1">
                        <span className="font-semibold">{name}</span> {describeConflict(c)}.
                      </span>
                      <span role="radiogroup" aria-label={`What to do with ${name}`} className="flex flex-wrap gap-1">
                        {options.map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={picked === value}
                            onClick={() => setAsking({ ...asking, choices: { ...asking.choices, [name]: value } })}
                            className={`rounded-md px-2 py-1 font-semibold ${picked === value ? "bg-accent text-on-accent" : "border border-muted-foreground/30 hover:bg-muted-foreground/10"}`}
                          >
                            {label}
                          </button>
                        ))}
                      </span>
                    </div>
                  );
                })}
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={finishAsking} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent">
                    Continue
                  </button>
                  <button type="button" onClick={() => setAsking(null)} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {!busy && results && (
              <ul className="flex flex-col gap-1">
                {results.map((r) => (
                  <li key={`${r.name}-${r.status}`}>
                    <span className="font-semibold">{r.name}</span>{" "}
                    <span className={RESULT_TONE[r.status]}>
                      {r.status === "indexed" ? `indexed, ${(r.chunks == null ? "" : num(r.chunks))} chunks` : `${r.status}: ${r.reason}`}
                    </span>
                    {r.metadata && <span className="block text-xs text-muted-foreground">{r.metadata.summary}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <Panel
          id="library"
          title="In your library"
          icon="library"
          count={files?.length}
          subtitle={files && filtered ? `Showing ${visible.length} of ${files.length}` : undefined}
          actions={
            <>
              {pending > 0 && (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() =>
                    void run("Indexing...", async () => {
                      await indexNow();
                      await refresh();
                    })
                  }
                  className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-sm font-semibold text-accent transition active:scale-95 disabled:opacity-50"
                >
                  Index now ({pending})
                </button>
              )}
              <Popover icon="filter" label="Filter files" active={filtered}>
                {() => (
                  <div className="flex flex-col gap-3">
                    <input
                      type="search"
                      value={filters.query}
                      onChange={(e) => setFilters({ ...filters, query: e.target.value })}
                      placeholder="Name contains..."
                      aria-label="Filter by name"
                      className="well w-full rounded-lg px-2.5 py-1.5 text-sm"
                    />
                    <Segmented
                      label="Type"
                      value={filters.kind}
                      options={[
                        { value: "all", label: "All" },
                        { value: "pdf", label: "PDFs" },
                        { value: "image", label: "Images" },
                        { value: "text", label: "Text and documents" },
                      ]}
                      onChange={(kind) => setFilters({ ...filters, kind })}
                    />
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-muted-foreground">Status</span>
                      <select
                        value={filters.status}
                        onChange={(e) => setFilters({ ...filters, status: e.target.value as Filters["status"] })}
                        className="well rounded-lg px-2.5 py-1.5 text-sm"
                      >
                        <option value="all">Any status</option>
                        <option value="ready">Indexed</option>
                        <option value="attention">Needs attention</option>
                        <option value="locked">Needs password</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={filters.ocr} onChange={(e) => setFilters({ ...filters, ocr: e.target.checked })} className="accent-accent" />
                      Read with OCR
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={filters.locked} onChange={(e) => setFilters({ ...filters, locked: e.target.checked })} className="accent-accent" />
                      Password-protected
                    </label>
                    {filtered && (
                      <button type="button" onClick={() => setFilters(NO_FILTERS)} className="self-start text-xs font-semibold text-accent">
                        Reset filters
                      </button>
                    )}
                  </div>
                )}
              </Popover>
              <Popover icon="sort" label="Sort files" active={sortKey !== "name" || sort.dir !== "asc"}>
                {(close) => (
                  <div className="flex flex-col gap-1">
                    {SORT_LABELS.filter(([k]) => withDates || !["added", "indexed", "modified"].includes(k)).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={sortKey === k}
                        onClick={() => {
                          setSort({ key: k, dir: sortKey === k && sort.dir === "asc" ? "desc" : sortKey === k ? "asc" : k === "name" || k === "status" ? "asc" : "desc" });
                          close();
                        }}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-semibold transition-colors hover:bg-accent/10 ${sortKey === k ? "text-accent" : ""}`}
                      >
                        {label}
                        {sortKey === k && <span className="text-xs">{sort.dir === "asc" ? "ascending" : "descending"}</span>}
                      </button>
                    ))}
                    <p className="px-2.5 pt-1 text-xs text-muted-foreground">Click the current choice again to reverse it.</p>
                  </div>
                )}
              </Popover>
            </>
          }
        >
          {!files ? (
            <p className="text-sm text-muted-foreground">{error ? "Couldn't load the document list." : "Loading..."}</p>
          ) : files.length === 0 ? (
            <p className="text-sm text-muted-foreground">No files yet. Drop some above.</p>
          ) : visible.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No files match these filters.{" "}
              <button type="button" onClick={() => setFilters(NO_FILTERS)} className="font-semibold text-accent">
                Reset filters
              </button>
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="pb-2 font-semibold">Name</th>
                    <th className="pb-2 font-semibold">Status</th>
                    <th className="whitespace-nowrap pb-2 pl-3 text-right font-semibold">Chunks</th>
                    <th className="whitespace-nowrap pb-2 pl-3 text-right font-semibold">Size</th>
                    {withDates && (
                      <>
                        <th className="pb-2 pl-3 text-right font-semibold">Added</th>
                        <th className="pb-2 pl-3 text-right font-semibold">Indexed</th>
                        <th className="pb-2 pl-3 text-right font-semibold">Modified</th>
                      </>
                    )}
                    <th className="pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((f) => (
                    <Fragment key={f.name}>
                    <tr className="border-t border-muted-foreground/15">
                      <td className="py-2.5 pr-3">
                        <div className="flex max-w-sm items-center">
                          <span className="truncate font-semibold" title={f.name}>
                            {f.name}
                          </span>
                          <Badges f={f} />
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[f.status].tone}`}>
                          {STATUS[f.status].label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular-nums">{num(f.chunks)}</td>
                      <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular-nums">{f.size === null ? "–" : formatBytes(f.size)}</td>
                      {withDates &&
                        [f.added_at, f.indexed_at, f.modified_at].map((iso, i) => (
                          <td key={i} className="whitespace-nowrap py-2.5 pl-3 text-right tabular-nums text-muted-foreground" title={iso ?? undefined}>
                            {formatWhen(iso, prefs, now)}
                          </td>
                        ))}
                      <td className="py-2.5 pl-3 text-right">
                        {f.status === "locked" && (
                          <form
                            className="mb-1 inline-flex items-center gap-1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              unlock(f.name);
                            }}
                          >
                            <label htmlFor={`pw-${f.name}`} className="sr-only">
                              Password for {f.name}
                            </label>
                            <input
                              id={`pw-${f.name}`}
                              type="password"
                              autoComplete="off"
                              value={unlocking === f.name ? password : ""}
                              onChange={(e) => {
                                setUnlocking(f.name);
                                setPassword(e.target.value);
                              }}
                              placeholder="Password"
                              className="well w-28 rounded-md px-2 py-1 text-xs"
                            />
                            <button
                              type="submit"
                              disabled={!!busy || unlocking !== f.name || !password}
                              className="rounded-md bg-accent/15 px-2 py-1 text-xs font-semibold text-accent disabled:opacity-50"
                            >
                              Unlock
                            </button>
                          </form>
                        )}
                        <button
                          type="button"
                          disabled={!!busy}
                          data-armed={confirm === f.name || undefined}
                          onClick={() => remove(f.name)}
                          className={`whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold transition-colors duration-200 disabled:opacity-50 ${
                            confirm === f.name ? "bg-red-500/15 text-red-500" : "text-muted-foreground hover:text-red-500"
                          }`}
                        >
                          {confirm === f.name ? "Click again to confirm" : f.status === "missing" ? "Remove from index" : "Delete"}
                        </button>
                        {f.status !== "missing" && (f.kind === "pdf" || f.kind === "image") && (
                          <button
                            type="button"
                            disabled={!!busy}
                            aria-expanded={protecting === f.name}
                            onClick={() => {
                              setNotice(null);
                              setProtecting(protecting === f.name ? null : f.name);
                            }}
                            className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-accent disabled:opacity-50"
                          >
                            Protect
                          </button>
                        )}
                      </td>
                    </tr>
                    {protecting === f.name && (
                      <tr>
                        <td colSpan={withDates ? 8 : 5} className="pb-3">
                          <ProtectForm
                            file={f}
                            busy={!!busy}
                            onCopy={(pw, cur) => downloadCopy(f.name, pw, cur)}
                            onProtect={(pw, cur) => protectStored(f.name, pw, cur)}
                            onClose={() => setProtecting(null)}
                          />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel id="collections" title="Collections" icon="folder">
          <Collections />
        </Panel>
      </div>
    </main>
  );
}
