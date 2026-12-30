"use client";

import { useState } from "react";
import { PROVIDER_LABEL, useChat } from "./chat-context";

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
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
  const { conversations, activeId, newChat, selectChat } = useChat();
  const [collapsed, setCollapsed] = useState(false);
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
            onClick={() => setCollapsed((c) => !c)}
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
        </div>

        <ul inert={collapsed} className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto text-sm ${fade}`}>
          {conversations.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => selectChat(c.id)}
                aria-current={c.id === activeId ? "true" : undefined}
                className={`w-full truncate rounded-lg px-3 py-2.5 text-left transition-colors duration-200 ${
                  c.id === activeId ? "bg-accent/10 font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {c.title}
              </button>
            </li>
          ))}
        </ul>

        <div inert={collapsed} className={`mt-auto ${fade}`}>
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
    </aside>
  );
}
