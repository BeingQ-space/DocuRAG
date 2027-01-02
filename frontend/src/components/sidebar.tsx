"use client";

import { useEffect, useRef, useState } from "react";
import { PROVIDER_LABEL, searchConversations, useChat, type Conversation, type SearchHit, type Settings, type Turn, type Version } from "./chat-context";
import { Icon } from "./icons";
import { Popover, useDisarm } from "./ui-controls";

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}


function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" strokeLinecap="round" />
    </svg>
  );
}

// One search result: chat, whether it's a question or answer, and the match in context.
function Hit({ hit, onOpen }: { hit: SearchHit; onOpen: () => void }) {
  const { snippet, matchAt, matchLength } = hit;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-lg px-3 py-2 text-left transition-colors duration-200 hover:bg-accent/10"
    >
      <span className="block truncate text-xs text-muted-foreground">
        {hit.chatTitle}, {hit.role === "question" ? "your question" : "an answer"}
      </span>
      <span className="mt-0.5 block text-sm">
        {snippet.slice(0, matchAt)}
        <mark className="rounded bg-accent/30 px-0.5 text-foreground">{snippet.slice(matchAt, matchAt + matchLength)}</mark>
        {snippet.slice(matchAt + matchLength)}
      </span>
    </button>
  );
}

function ChipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" strokeLinecap="round" />
    </svg>
  );
}

// The model menu, shared by the expanded picker and the collapsed rail's
// shortcut. Provider headers are styled apart from the models under them.
function ModelMenu({ onClose, className }: { onClose: () => void; className: string }) {
  const { providers, modelsError, selection, setSelection } = useChat();
  const menuRef = useRef<HTMLDivElement>(null);

  // Move focus into the menu so the keyboard (and Escape) work right away.
  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label="Choose a model"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className={`glass-menu max-h-[60vh] overflow-y-auto rounded-xl p-1.5 animate-fade-up motion-reduce:animate-none ${className}`}
    >
      {modelsError ? (
        <p className="p-2 text-xs text-red-500">Can&apos;t reach the API to list models.</p>
      ) : !providers ? (
        <p className="p-2 text-xs text-muted-foreground">Loading models...</p>
      ) : (
        providers.map((p, i) => (
          <div key={p.provider} role="group" aria-label={PROVIDER_LABEL[p.provider] ?? p.provider}
            className={i > 0 ? "mt-1.5 border-t border-muted-foreground/20 pt-1.5" : ""}
          >
            <p className="flex flex-wrap items-baseline justify-between gap-x-2 px-2 pb-1 pt-1 text-xs font-semibold text-muted-foreground">
              <span>{PROVIDER_LABEL[p.provider] ?? p.provider}</span>
              {!p.available && p.note && (
                <span className="font-medium normal-case tracking-normal text-amber-600 dark:text-amber-400">{p.note}</span>
              )}
            </p>
            {p.models.map((m) => {
              const active = selection?.provider === p.provider && selection.model === m;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={!p.available}
                  aria-pressed={active}
                  onClick={() => {
                    setSelection({ provider: p.provider, model: m });
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg py-1.5 pl-4 pr-2 text-left text-sm transition-colors duration-150 disabled:opacity-40 ${
                    active ? "bg-accent/15 font-semibold text-accent" : "hover:bg-accent/10"
                  }`}
                >
                  <span className="truncate">{m}</span>
                  {active && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}

// Expanded sidebar's model picker: shows the current model and opens the menu upward.
function ModelPicker() {
  const { providers, modelsError, selection } = useChat();
  const [open, setOpen] = useState(false);

  if (modelsError) return <p className="text-xs text-red-500">Can&apos;t reach the API to list models.</p>;
  if (!providers) return <p className="text-xs text-muted-foreground">Loading models...</p>;

  const notes = providers.filter((p) => !p.available && p.note);

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={selection ? `Model: ${selection.model}. Change model` : "Choose a model"}
        onClick={() => setOpen((o) => !o)}
        className="glass flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors duration-200 hover:text-accent"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{selection?.model ?? "Choose a model"}</span>
          {selection && (
            <span className="block text-xs text-muted-foreground">{PROVIDER_LABEL[selection.provider] ?? selection.provider}</span>
          )}
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
          className={`flex-shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "" : "rotate-180"}`}
        >
          <path d="M6 15l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <ModelMenu onClose={() => setOpen(false)} className="absolute bottom-full left-0 z-30 mb-2 w-full" />
        </>
      )}
      {notes.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {notes.map((p) => (
            <li key={p.provider}>
              {PROVIDER_LABEL[p.provider] ?? p.provider}: {p.note}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Every version in a chat, on every branch.
function allVersions(turn: Turn | null): Version[] {
  if (!turn) return [];
  return turn.versions.flatMap((v) => [v, ...allVersions(v.next)]);
}

function lastActivity(c: Conversation): number {
  return Math.max(0, ...allVersions(c.root).map((v) => v.answeredAt ?? v.askedAt ?? 0));
}

function modelsUsed(chats: Conversation[]): string[] {
  const names = new Set<string>();
  for (const c of chats) for (const v of allVersions(c.root)) if (v.reply?.role === "assistant") names.add(v.reply.meta.model);
  return [...names].sort((a, b) => a.localeCompare(b));
}

// The chat list as the sidebar shows it: filtered, then sorted. "Newest first" is
// the order chats were made in (new ones go on top).
export function arrangeChats(chats: Conversation[], sort: Settings["chatSort"], filter: Settings["chatFilter"]): Conversation[] {
  const kept = chats.filter((c) => {
    const vs = allVersions(c.root);
    if (filter.mode === "sourced" && !vs.some((v) => !v.freeform)) return false;
    if (filter.mode === "freeform" && !vs.some((v) => v.freeform)) return false;
    if (filter.model && !vs.some((v) => v.reply?.role === "assistant" && v.reply.meta.model === filter.model)) return false;
    if (filter.withFiles && !vs.some((v) => v.files?.length)) return false;
    return true;
  });
  if (sort === "oldest") return [...kept].reverse();
  if (sort === "az") return [...kept].sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "active") return [...kept].sort((a, b) => lastActivity(b) - lastActivity(a));
  return kept;
}

function ChatOrder({ models }: { models: string[] }) {
  const { prefs, setPref } = useChat();
  const f = prefs.chatFilter;
  const option = (on: boolean) => `rounded-lg px-2 py-1 text-xs font-semibold ${on ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"}`;
  const sorts: [Settings["chatSort"], string][] = [["newest", "Newest first"], ["active", "Recently active"], ["oldest", "Oldest first"], ["az", "A to Z"]];
  const modes: [Settings["chatFilter"]["mode"], string][] = [["all", "All"], ["sourced", "Sourced"], ["freeform", "Freeform"]];
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Sort chats" className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-muted-foreground">Sort</p>
        <div className="flex flex-wrap gap-1">
          {sorts.map(([k, name]) => (
            <button key={k} type="button" role="radio" aria-checked={prefs.chatSort === k} onClick={() => setPref("chatSort", k)} className={option(prefs.chatSort === k)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div role="radiogroup" aria-label="Show chats with answers in" className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-muted-foreground">Answers in</p>
        <div className="flex flex-wrap gap-1">
          {modes.map(([k, name]) => (
            <button key={k} type="button" role="radio" aria-checked={f.mode === k} onClick={() => setPref("chatFilter", { ...f, mode: k })} className={option(f.mode === k)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      {models.length > 0 && (
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold text-muted-foreground">Model</span>
          <select
            aria-label="Only chats answered by"
            value={f.model ?? ""}
            onChange={(e) => setPref("chatFilter", { ...f, model: e.target.value || null })}
            className="well rounded-lg px-2 py-1.5 text-xs"
          >
            <option value="">Any model</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={f.withFiles} onChange={(e) => setPref("chatFilter", { ...f, withFiles: e.target.checked })} className="h-4 w-4 accent-accent" />
        Only chats with added files
      </label>
      {(prefs.chatSort !== "newest" || f.mode !== "all" || f.model || f.withFiles) && (
        <button
          type="button"
          onClick={() => {
            setPref("chatSort", "newest");
            setPref("chatFilter", { mode: "all", model: null, withFiles: false });
          }}
          className="self-start text-xs font-semibold text-accent"
        >
          Reset
        </button>
      )}
    </div>
  );
}

// Delete every chat: an icon with the chat list's other tools, asking in a small
// dialog first (Cancel is the default; a click outside or Escape cancels too).
function DeleteAllChats({ count, onDelete }: { count: number; onDelete: () => void }) {
  if (count === 0) return null;
  return (
    <Popover icon="trash" label="Delete all chats" wide>
      {(close) => (
        <div className="flex flex-col gap-2">
          <p className="font-semibold">Delete all {count} chat{count === 1 ? "" : "s"}?</p>
          <p className="text-xs text-muted-foreground">
            This can&apos;t be undone. To keep a copy, export them first in Settings &gt; Your chats. Your documents aren&apos;t affected.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" autoFocus onClick={close} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onDelete();
                close();
              }}
              className="rounded-lg bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-500"
            >
              <span className="flex items-center gap-1.5">
                <Icon name="trash" size={12} />
                Delete all
              </span>
            </button>
          </div>
        </div>
      )}
    </Popover>
  );
}

export function Sidebar() {
  const {
    conversations,
    activeId,
    newChat,
    selectChat,
    deleteChat,
    clearChats,
    saveStatus,
    prefs,
    setPref,
    reveal,
    sidebarCollapsed: collapsed,
    setSidebarCollapsed: setCollapsed,
    selection,
  } = useChat();
  const [modelMenu, setModelMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  useDisarm(confirmDelete !== null, () => setConfirmDelete(null));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const hits = searching ? searchConversations(conversations, query) : [];
  const shown = arrangeChats(conversations, prefs.chatSort, prefs.chatFilter);
  const filtering = prefs.chatFilter.mode !== "all" || prefs.chatFilter.model !== null || prefs.chatFilter.withFiles;

  // Put the cursor in the search box when it opens.
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);

  function closeSearch() {
    setSearching(false);
    setQuery("");
  }
  const fade = `transition-opacity duration-200 motion-reduce:transition-none ${
    collapsed ? "pointer-events-none opacity-0" : "opacity-100"
  }`;

  return (
    <aside
      aria-label="Chats"
      className={`relative flex min-h-0 flex-col transition-[width] duration-300 ease-out motion-reduce:transition-none max-[680px]:hidden ${
        collapsed ? "w-16" : "w-[260px]"
      }`}
    >
      {/* Fixed-width contents, clipped by this wrapper while the width animates.
          The clip lives here (not on the aside) so the model menu can open beside the rail. */}
      <div className="absolute inset-0 overflow-hidden">
      <div className="flex h-full w-[260px] flex-col gap-5 p-5">
        <div className="-ml-2.5 flex items-center gap-2">
          <button
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={() => {
              setCollapsed(!collapsed);
              setModelMenu(false);
            }}
            className="glass flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition active:scale-95"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
              className={`transition-transform duration-300 motion-reduce:transition-none ${collapsed ? "rotate-180" : ""}`}
            >
              <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={newChat}
            inert={collapsed}
            className={`flex items-center gap-2 rounded-lg border border-accent/20 bg-accent/10 px-3.5 py-2.5 text-sm font-bold text-accent active:scale-95 ${fade}`}
          >
            <PlusIcon />
            New chat
          </button>
          <button
            type="button"
            aria-label={searching ? "Close search" : "Search chats"}
            aria-pressed={searching}
            title="Search chats"
            onClick={() => (searching ? closeSearch() : setSearching(true))}
            inert={collapsed}
            className={`glass flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg active:scale-95 ${
              searching ? "text-accent" : "text-muted-foreground"
            } ${fade}`}
          >
            <SearchIcon />
          </button>
        </div>

        {searching && (
          <div inert={collapsed} className={`animate-fade-up motion-reduce:animate-none ${fade}`}>
            <label htmlFor="chat-search" className="sr-only">
              Search all chats
            </label>
            <input
              id="chat-search"
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && closeSearch()}
              placeholder="Search all chats..."
              className="glass w-full rounded-lg px-3 py-2 text-sm"
            />
          </div>
        )}

        {searching ? (
          <div
            inert={collapsed}
            aria-live="polite"
            className={`flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto ${fade}`}
          >
            {query.trim().length < 2 ? (
              <p className="px-3 text-xs text-muted-foreground">Type at least 2 characters.</p>
            ) : hits.length === 0 ? (
              <p className="px-3 text-xs text-muted-foreground">No matches in any chat.</p>
            ) : (
              hits.map((h) => (
                <Hit
                  key={`${h.versionId}-${h.role}`}
                  hit={h}
                  onOpen={() => reveal(h.chatId, h.versionId, h.role)}
                />
              ))
            )}
          </div>
        ) : (
        <>
        <div inert={collapsed} className={`relative -mb-2 flex items-center gap-1 ${fade}`}>
          <h2 className="flex-1 pl-1 text-xs font-semibold text-muted-foreground">
            Chats <span className="tabular-nums">{filtering ? `${shown.length} of ${conversations.length}` : conversations.length}</span>
          </h2>
          <Popover icon="sort" label="Sort and filter chats" active={prefs.chatSort !== "newest" || filtering} wide>
            {() => <ChatOrder models={modelsUsed(conversations)} />}
          </Popover>
          <DeleteAllChats count={conversations.filter((c) => c.root).length} onDelete={clearChats} />
        </div>
        <ul inert={collapsed} className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto text-sm ${fade}`}>
          {filtering && shown.length === 0 && (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              No chats match.{" "}
              <button type="button" onClick={() => setPref("chatFilter", { mode: "all", model: null, withFiles: false })} className="font-semibold text-accent">
                Show all
              </button>
            </li>
          )}
          {shown.map((c) => (
            <li key={c.id} className="group relative">
              <button
                type="button"
                onClick={() => selectChat(c.id)}
                aria-current={c.id === activeId ? "true" : undefined}
                className={`w-full truncate rounded-lg py-2.5 pl-3 pr-10 text-left transition-colors duration-200 ${
                  c.id === activeId ? "bg-accent/10 font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {c.title}
              </button>
              {/* Two-step delete: first click arms it, second click deletes; any other click undoes it. */}
              <button
                type="button"
                data-armed={confirmDelete === c.id || undefined}
                aria-label={confirmDelete === c.id ? `Confirm delete ${c.title}` : `Delete ${c.title}`}
                title={confirmDelete === c.id ? "Click again to delete" : "Delete chat"}
                onClick={() => {
                  if (confirmDelete === c.id) {
                    deleteChat(c.id);
                    setConfirmDelete(null);
                  } else {
                    setConfirmDelete(c.id);
                    setTimeout(() => setConfirmDelete((d) => (d === c.id ? null : d)), 3000);
                  }
                }}
                className={`absolute right-1 top-1/2 flex h-8 -translate-y-1/2 items-center justify-center rounded-md px-2 text-xs font-semibold transition duration-200 focus:opacity-100 group-hover:opacity-100 motion-reduce:transition-none ${
                  confirmDelete === c.id
                    ? "bg-red-600 text-white opacity-100 shadow-sm" // solid, so the chat's title never shows through
                    : "text-muted-foreground opacity-0 hover:text-red-500"
                }`}
              >
                {confirmDelete === c.id ? (
                  "Delete?"
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </li>
          ))}
        </ul>
        </>
        )}

        <div inert={collapsed} className={`mt-auto ${fade}`}>
          {saveStatus !== "ok" && (
            <p role="status" className="mb-3 text-xs text-amber-600 dark:text-amber-400">
              {saveStatus === "trimmed"
                ? "Browser storage is nearly full: passage texts of other chats weren't saved."
                : "Couldn't save chats: browser storage is full. Delete some chats."}
            </p>
          )}
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">Model</h2>
          <ModelPicker />
        </div>
      </div>
      </div>

      {/* Collapsed shortcut: new chat, just below the toggle. */}
      <button
        type="button"
        aria-label="New chat"
        onClick={newChat}
        inert={!collapsed}
        className={`absolute left-2.5 top-[4.75rem] flex h-11 w-11 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-accent transition duration-200 active:scale-95 motion-reduce:transition-none ${
          collapsed ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <PlusIcon />
      </button>
      <button
        type="button"
        aria-label="Search chats"
        onClick={() => {
          setCollapsed(false);
          setSearching(true);
        }}
        inert={!collapsed}
        className={`glass absolute left-2.5 top-[8.25rem] flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition duration-200 active:scale-95 motion-reduce:transition-none ${
          collapsed ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <SearchIcon />
      </button>
      <button
        type="button"
        aria-label="Choose model"
        aria-expanded={modelMenu}
        title={selection ? `Model: ${selection.model}` : "Choose model"}
        onClick={() => setModelMenu((open) => !open)}
        inert={!collapsed}
        className={`glass absolute bottom-5 left-2.5 flex h-11 w-11 items-center justify-center rounded-lg transition duration-200 active:scale-95 motion-reduce:transition-none ${
          modelMenu ? "text-accent" : "text-muted-foreground"
        } ${collapsed ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <ChipIcon />
      </button>
      {modelMenu && collapsed && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-20" onClick={() => setModelMenu(false)} />
          <ModelMenu onClose={() => setModelMenu(false)} className="absolute bottom-5 left-full z-30 ml-2 w-64" />
        </>
      )}
    </aside>
  );
}
