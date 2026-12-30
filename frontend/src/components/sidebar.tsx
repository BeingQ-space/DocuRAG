"use client";

import { useEffect, useRef, useState } from "react";
import { PROVIDER_LABEL, searchConversations, useChat, type SearchHit } from "./chat-context";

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
        {hit.chatTitle} · {hit.role === "question" ? "You" : "Answer"}
      </span>
      <span className="mt-0.5 block text-sm">
        {snippet.slice(0, matchAt)}
        <mark className="rounded bg-accent/30 px-0.5 text-foreground">{snippet.slice(matchAt, matchAt + matchLength)}</mark>
        {snippet.slice(matchAt + matchLength)}
      </span>
    </button>
  );
}

function ModelPicker() {
  const { providers, modelsError, selection, setSelection } = useChat();

  if (modelsError) return <p className="text-xs text-red-500">Can&apos;t reach the API to list models.</p>;
  if (!providers) return <p className="text-xs text-muted-foreground">Loading models...</p>;

  const notes = providers.filter((p) => !p.available && p.note);

  return (
    <>
      <label htmlFor="model-picker" className="sr-only">
        Model
      </label>
      <select
        id="model-picker"
        value={selection ? `${selection.provider}::${selection.model}` : ""}
        onChange={(e) => {
          const [provider, ...rest] = e.target.value.split("::");
          setSelection({ provider, model: rest.join("::") });
        }}
        className="glass w-full rounded-lg px-3 py-2 text-sm"
      >
        {providers.map((p) => (
          <optgroup key={p.provider} label={PROVIDER_LABEL[p.provider] ?? p.provider}>
            {p.models.length === 0 ? (
              <option disabled value="">
                {p.note ?? "Unavailable"}
              </option>
            ) : (
              p.models.map((m) => (
                <option key={m} value={`${p.provider}::${m}`} disabled={!p.available}>
                  {m}
                  {p.available ? "" : " (unavailable)"}
                </option>
              ))
            )}
          </optgroup>
        ))}
      </select>
      {notes.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {notes.map((p) => (
            <li key={p.provider}>
              {PROVIDER_LABEL[p.provider] ?? p.provider}: {p.note}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function Sidebar() {
  const {
    conversations,
    activeId,
    newChat,
    selectChat,
    deleteChat,
    saveStatus,
    reveal,
    sidebarCollapsed: collapsed,
    setSidebarCollapsed: setCollapsed,
  } = useChat();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const hits = searching ? searchConversations(conversations, query) : [];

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
      className={`relative flex min-h-0 flex-col overflow-hidden transition-[width] duration-300 ease-out motion-reduce:transition-none max-[680px]:hidden ${
        collapsed ? "w-16" : "w-[260px]"
      }`}
    >
      {/* Fixed-width contents: the panel's width animates and clips them. */}
      <div className="flex min-h-0 w-[260px] flex-1 flex-col gap-5 p-5">
        <div className="-ml-2.5 flex items-center gap-2">
          <button
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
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
              className="glass w-full rounded-lg px-3 py-2 text-sm outline-none"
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
        <ul inert={collapsed} className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto text-sm ${fade}`}>
          {conversations.map((c) => (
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
              {/* Two-step delete: first click arms it, second click deletes. */}
              <button
                type="button"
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
                    ? "bg-red-500/15 text-red-500 opacity-100"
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
        )}

        <div inert={collapsed} className={`mt-auto ${fade}`}>
          {saveStatus !== "ok" && (
            <p role="status" className="mb-3 text-xs text-amber-600 dark:text-amber-400">
              {saveStatus === "trimmed"
                ? "Browser storage is nearly full: passage texts of other chats weren't saved."
                : "Couldn't save chats: browser storage is full. Delete some chats."}
            </p>
          )}
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Model</h2>
          <ModelPicker />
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
    </aside>
  );
}
