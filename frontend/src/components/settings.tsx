"use client";

import { useRef, useState, type ReactNode } from "react";
import { API_URL, useChat } from "./chat-context";
import { formatBytes, usageStats } from "./insights";

const STORAGE_LIMIT = 5 * 1024 * 1024; // what browsers typically allow per site

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="glass rounded-2xl p-5">
      <h3 className="text-sm font-bold">{title}</h3>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

const button =
  "rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2 text-sm font-semibold text-accent transition active:scale-95 disabled:opacity-50";

export function Settings() {
  const { conversations, activeId, importChats, clearChats } = useChat();
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const usage = usageStats(conversations);
  const backup = JSON.stringify({ v: 1, conversations, activeId });
  const used = Math.min(100, (backup.length / STORAGE_LIMIT) * 100);

  function exportChats() {
    const url = URL.createObjectURL(new Blob([backup], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `docurag-chats-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNote({ text: `Exported ${usage.chats} chat${usage.chats === 1 ? "" : "s"}.` });
  }

  async function importFile(file: File) {
    try {
      const added = importChats(JSON.parse(await file.text()));
      setNote({ text: added === 0 ? "Nothing new: every chat in that backup is already here." : `Imported ${added} chat${added === 1 ? "" : "s"}.` });
    } catch (e) {
      setNote({ text: e instanceof Error && !(e instanceof SyntaxError) ? e.message : "That file isn't valid JSON.", error: true });
    }
  }

  function deleteAll() {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    clearChats();
    setConfirmClear(false);
    setNote({ text: "All chats deleted." });
  }

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <h2 className="text-xl font-bold">Settings</h2>

        <Section title="Your chats">
          <p className="text-sm text-muted-foreground">
            Chats are saved in this browser only. Export a backup to keep them safe or move them to another browser.
          </p>
          <div>
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-muted-foreground">
                {usage.chats} chat{usage.chats === 1 ? "" : "s"}, {usage.questions} question{usage.questions === 1 ? "" : "s"}
              </span>
              <span className="font-semibold">
                {formatBytes(backup.length)} of about {formatBytes(STORAGE_LIMIT)}
              </span>
            </div>
            <div
              role="meter"
              aria-label="Browser storage used by chats"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(used)}
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted-foreground/15"
            >
              <div
                className={`h-full rounded-full ${used >= 95 ? "bg-red-500" : used >= 85 ? "bg-amber-500" : "bg-accent"}`}
                style={{ width: `${used}%` }}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={exportChats} disabled={usage.chats === 0} className={button}>
              Export all chats
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className={button}>
              Import backup
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              aria-label="Choose a chat backup to import"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importFile(file);
              }}
            />
            <button
              type="button"
              onClick={deleteAll}
              disabled={usage.chats === 0}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition active:scale-95 disabled:opacity-50 ${
                confirmClear ? "bg-red-500/15 text-red-500" : "text-muted-foreground hover:text-red-500"
              }`}
            >
              {confirmClear ? "Click again to delete every chat" : "Delete all chats"}
            </button>
          </div>
          {note && (
            <p role="status" className={`text-sm ${note.error ? "text-red-500" : "text-muted-foreground"}`}>
              {note.text}
            </p>
          )}
        </Section>

        <Section title="About">
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">API address</dt>
              <dd className="font-semibold">{API_URL}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <a href={`${API_URL}/docs`} target="_blank" rel="noreferrer" className={button}>
              API documentation
            </a>
            <a href="https://github.com/BeingQ-space/DocuRAG" target="_blank" rel="noreferrer" className={button}>
              Source code
            </a>
          </div>
        </Section>
      </div>
    </main>
  );
}
