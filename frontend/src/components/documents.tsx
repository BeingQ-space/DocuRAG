"use client";

import { useEffect, useRef, useState } from "react";
import {
  deleteDocument,
  fetchDocuments,
  indexNow,
  uploadPdfs,
  type DocFile,
  type DocStatus,
  type UploadResult,
} from "./documents-api";
import { formatBytes } from "./insights";

const STATUS: Record<DocStatus, { label: string; tone: string }> = {
  indexed: { label: "Indexed", tone: "bg-accent/15 text-accent" },
  changed: { label: "Changed since indexing", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  not_indexed: { label: "Not indexed", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  missing: { label: "File missing, still searchable", tone: "bg-red-500/15 text-red-500" },
};

const RESULT_TONE: Record<UploadResult["status"], string> = {
  indexed: "text-accent",
  failed: "text-amber-600 dark:text-amber-400",
  rejected: "text-red-500",
};

export function Documents() {
  const [files, setFiles] = useState<DocFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<UploadResult[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchDocuments()
      .then((f) => !cancelled && setFiles(f))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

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

  function upload(list: File[]) {
    if (list.length === 0) return;
    setResults(null);
    void run(`Uploading and indexing ${list.length} PDF${list.length === 1 ? "" : "s"}... big files take a while`, async () => {
      const r = await uploadPdfs(list);
      setFiles(r.files);
      setResults(r.results);
    });
  }

  function remove(name: string) {
    if (confirm !== name) {
      setConfirm(name);
      setTimeout(() => setConfirm((c) => (c === name ? null : c)), 3000);
      return;
    }
    setConfirm(null);
    void run(`Removing ${name}...`, async () => setFiles(await deleteDocument(name)));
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
              {files.length} PDF{files.length === 1 ? "" : "s"} · {totalChunks.toLocaleString()} chunks searchable
            </p>
          )}
        </div>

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
          className={`glass flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition-colors duration-200 ${
            dragging ? "border-accent bg-accent/10" : "border-muted-foreground/30"
          }`}
        >
          <p className="font-semibold">Drop PDFs here</p>
          <p className="text-sm text-muted-foreground">or</p>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => inputRef.current?.click()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-white transition active:scale-95 disabled:opacity-50 dark:text-[#0B1220]"
          >
            Choose files
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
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
            PDFs with selectable text, up to 100 MB each. A file with the same name is replaced and re-indexed.
          </p>
        </div>

        {(busy || error || results) && (
          <div aria-live="polite" className="glass animate-fade-up rounded-2xl p-4 text-sm motion-reduce:animate-none">
            {busy && <p className="animate-pulse text-muted-foreground motion-reduce:animate-none">{busy}</p>}
            {error && <p className="text-red-500">{error}</p>}
            {!busy && results && (
              <ul className="flex flex-col gap-1">
                {results.map((r) => (
                  <li key={`${r.name}-${r.status}`}>
                    <span className="font-semibold">{r.name}</span>{" "}
                    <span className={RESULT_TONE[r.status]}>
                      {r.status === "indexed" ? `indexed, ${r.chunks?.toLocaleString()} chunks` : `${r.status}: ${r.reason}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <section className="glass rounded-2xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold">In your library</h3>
            {pending > 0 && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void run("Indexing...", async () => {
                    await indexNow();
                    setFiles(await fetchDocuments());
                  })
                }
                className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-sm font-semibold text-accent transition active:scale-95 disabled:opacity-50"
              >
                Index now ({pending})
              </button>
            )}
          </div>

          {!files ? (
            <p className="text-sm text-muted-foreground">{error ? "Couldn't load the document list." : "Loading..."}</p>
          ) : files.length === 0 ? (
            <p className="text-sm text-muted-foreground">No PDFs yet. Drop some above.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="pb-2 font-semibold">Name</th>
                    <th className="pb-2 font-semibold">Status</th>
                    <th className="pb-2 text-right font-semibold">Chunks</th>
                    <th className="pb-2 text-right font-semibold">Size</th>
                    <th className="pb-2 text-right font-semibold">Modified</th>
                    <th className="pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.name} className="border-t border-muted-foreground/15">
                      <td className="max-w-xs truncate py-2.5 pr-3 font-semibold" title={f.name}>
                        {f.name}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[f.status].tone}`}>
                          {STATUS[f.status].label}
                        </span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{f.chunks.toLocaleString()}</td>
                      <td className="py-2.5 text-right tabular-nums">{f.size === null ? "–" : formatBytes(f.size)}</td>
                      <td className="whitespace-nowrap py-2.5 text-right text-muted-foreground">
                        {f.modified === null ? "–" : new Date(f.modified * 1000).toLocaleDateString()}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => remove(f.name)}
                          className={`whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold transition-colors duration-200 disabled:opacity-50 ${
                            confirm === f.name ? "bg-red-500/15 text-red-500" : "text-muted-foreground hover:text-red-500"
                          }`}
                        >
                          {confirm === f.name ? "Click again to confirm" : f.status === "missing" ? "Remove from index" : "Delete"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
