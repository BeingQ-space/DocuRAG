"use client";

// Collections: named sets of documents. A chat can ask within one of them, or
// within documents picked by hand, instead of the whole library.
import { useEffect, useRef, useState } from "react";

import { scopeLabel, useChat, type ChatScope } from "./chat-context";
import { deleteCollection, fetchDocuments, saveCollection, type DocFile } from "./documents-api";

const BOX = "rounded-lg border border-muted-foreground/20 bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const BUTTON = "rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors hover:bg-muted-foreground/10";
const PRIMARY = "rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50";

// Every document in the library, loaded once per component that needs it.
function useDocuments(): { files: DocFile[]; error: string | null } {
  const [files, setFiles] = useState<DocFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchDocuments()
      .then((list) => !cancelled && setFiles(list))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Couldn't load your documents."));
    return () => {
      cancelled = true;
    };
  }, []);
  return { files, error };
}

function Checkbox({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted-foreground/10">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 flex-shrink-0 accent-accent" />
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      {note && <span className="flex-shrink-0 text-xs text-muted-foreground">{note}</span>}
    </label>
  );
}

// The button beside the composer: what this chat asks within, and a menu to change it.
export function ScopePicker() {
  const { scope, setScope, collections, freeform } = useChat();
  const [open, setOpen] = useState(false);
  const { files } = useDocuments();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (freeform) return null; // Freeform answers don't use your files at all

  const picked = new Set(scope?.documents ?? []);
  const choose = (next: ChatScope | null) => {
    setScope(next);
    setOpen(false);
  };
  const toggle = (name: string) => {
    const documents = picked.has(name) ? [...picked].filter((d) => d !== name) : [...picked, name];
    setScope(documents.length ? { collection: null, documents } : null);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Choose which documents this chat asks within"
        className={`mb-2.5 flex max-w-[12rem] flex-shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
          scope ? "bg-accent/15 text-accent hover:bg-accent/25" : "text-muted-foreground hover:bg-muted-foreground/10"
        }`}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17.5z" strokeLinejoin="round" />
        </svg>
        <span className="truncate">{scopeLabel(scope)}</span>
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close" tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Ask within" className="glass-menu absolute bottom-full left-0 z-20 mb-2 max-h-96 w-72 overflow-y-auto rounded-xl p-2 text-sm">
            <p className="px-2 pb-1 pt-1 text-xs font-semibold text-muted-foreground">Ask within</p>
            <button type="button" onClick={() => choose(null)} className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted-foreground/10 ${!scope ? "text-accent" : ""}`}>
              All documents
            </button>
            {(collections ?? []).length > 0 && (
              <>
                <p className="px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground">Collections</p>
                {(collections ?? []).map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => choose({ collection: c.name, documents: c.documents })}
                    disabled={c.documents.length === 0}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted-foreground/10 disabled:opacity-50 ${
                      scope?.collection === c.name ? "text-accent" : ""
                    }`}
                  >
                    <span className="min-w-0 truncate">{c.name}</span>
                    <span className="flex-shrink-0 text-xs text-muted-foreground">
                      {c.documents.length === 0 ? "empty" : `${c.documents.length}`}
                    </span>
                  </button>
                ))}
              </>
            )}
            <p className="px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground">Or pick documents</p>
            {files.length === 0 ? (
              <p className="px-2 pb-1 text-xs text-muted-foreground">Your library is empty.</p>
            ) : (
              files.map((f) => <Checkbox key={f.name} label={f.name} checked={picked.has(f.name)} onChange={() => toggle(f.name)} />)
            )}
          </div>
        </>
      )}
    </div>
  );
}

// The Documents page: make collections, change what's in them, rename, remove.
export function Collections() {
  const { collections, reloadCollections } = useChat();
  const { files, error } = useDocuments();
  const [editing, setEditing] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function run(job: () => Promise<unknown>) {
    setWorking(true);
    setProblem(null);
    try {
      await job();
      reloadCollections();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setWorking(false);
    }
  }

  const list = collections ?? [];
  const open = list.find((c) => c.name === editing) ?? null;

  return (
    <section aria-labelledby="collections-heading" className="well flex flex-col gap-3 rounded-2xl p-4">
      <div>
        <h2 id="collections-heading" className="text-sm font-semibold">
          Collections
        </h2>
        <p className="text-xs text-muted-foreground">
          Group documents so a chat can ask within them instead of your whole library. Pick one beside the message box.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New collection"
          aria-label="New collection name"
          maxLength={60}
          className={BOX}
        />
        <button
          type="button"
          disabled={!newName.trim() || working}
          onClick={() =>
            void run(async () => {
              await saveCollection(newName.trim(), []);
              setEditing(newName.trim());
              setNewName("");
            })
          }
          className={PRIMARY}
        >
          Create
        </button>
      </div>

      {problem && <p className="text-xs text-red-500">{problem}</p>}
      {error && <p className="text-xs text-red-500">{error}</p>}

      {list.length === 0 ? (
        <p className="text-xs text-muted-foreground">No collections yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((c) => (
            <li key={c.name} className="rounded-xl border border-muted-foreground/15 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.documents.length === 0
                      ? "No documents yet"
                      : `${c.documents.length} document${c.documents.length === 1 ? "" : "s"}, ${c.indexed} indexed`}
                  </p>
                </div>
                <div className="flex flex-shrink-0 items-center gap-1">
                  <button
                    type="button"
                    className={BUTTON}
                    onClick={() => {
                      setEditing(editing === c.name ? null : c.name);
                      setRenameTo(c.name);
                      setProblem(null);
                    }}
                  >
                    {editing === c.name ? "Done" : "Edit"}
                  </button>
                  <button
                    type="button"
                    className={`${BUTTON} text-red-500`}
                    disabled={working}
                    onClick={() => void run(() => deleteCollection(c.name))}
                  >
                    Remove
                  </button>
                </div>
              </div>

              {editing === c.name && open && (
                <div className="mt-3 flex flex-col gap-2 border-t border-muted-foreground/15 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={renameTo}
                      onChange={(e) => setRenameTo(e.target.value)}
                      aria-label={`Rename ${c.name}`}
                      maxLength={60}
                      className={BOX}
                    />
                    <button
                      type="button"
                      className={PRIMARY}
                      disabled={working || renameTo.trim() === c.name}
                      onClick={() =>
                        void run(async () => {
                          await saveCollection(c.name, c.documents, renameTo.trim());
                          setEditing(renameTo.trim());
                        })
                      }
                    >
                      Rename
                    </button>
                  </div>
                  {files.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Add documents to your library first.</p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto">
                      {files.map((f) => (
                        <Checkbox
                          key={f.name}
                          label={f.name}
                          note={f.status === "indexed" ? undefined : "not indexed"}
                          checked={open.documents.includes(f.name)}
                          onChange={(on) =>
                            void run(() =>
                              saveCollection(
                                c.name,
                                on ? [...open.documents, f.name] : open.documents.filter((d) => d !== f.name)
                              )
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
