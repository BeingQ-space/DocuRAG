"use client";

import { useState } from "react";
import { useChat } from "./chat-context";

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Anthropic",
  ollama: "Ollama (local)",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  groq: "Groq",
};

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} strokeLinecap="round" strokeLinejoin="round" />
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

  if (collapsed) {
    return (
      <aside aria-label="Chats" className="flex w-16 flex-col items-center gap-3 py-5 max-[680px]:hidden">
        <button
          type="button"
          aria-label="Expand sidebar"
          onClick={() => setCollapsed(false)}
          className="glass flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground"
        >
          <Chevron dir="right" />
        </button>
        <button
          type="button"
          aria-label="New chat"
          onClick={newChat}
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-accent"
        >
          <PlusIcon />
        </button>
      </aside>
    );
  }

  return (
    <aside aria-label="Chats" className="flex w-[260px] flex-col gap-5 p-5 max-[680px]:hidden">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={newChat}
          className="flex items-center gap-2 rounded-lg border border-accent/20 bg-accent/10 px-3.5 py-2.5 text-sm font-bold text-accent"
        >
          <PlusIcon />
          New chat
        </button>
        <button
          type="button"
          aria-label="Collapse sidebar"
          onClick={() => setCollapsed(true)}
          className="glass flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground"
        >
          <Chevron dir="left" />
        </button>
      </div>

      <ul className="flex flex-col gap-1.5 overflow-y-auto text-sm">
        {conversations.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => selectChat(c.id)}
              aria-current={c.id === activeId ? "true" : undefined}
              className={`w-full truncate rounded-lg px-3 py-2.5 text-left ${
                c.id === activeId ? "bg-accent/10 font-semibold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.title}
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-auto">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Model</h2>
        <ModelPicker />
      </div>
    </aside>
  );
}
