"use client";

import { useState } from "react";
import { useChat } from "./chat-context";
import { buildTranscript, type TranscriptFormat } from "./transcript";

const ACTIONS: { label: string; format: TranscriptFormat; kind: "copy" | "download" }[] = [
  { label: "Copy as Markdown", format: "markdown", kind: "copy" },
  { label: "Copy as plain text", format: "plain", kind: "copy" },
  { label: "Download .md", format: "markdown", kind: "download" },
  { label: "Download .txt", format: "plain", kind: "download" },
];

// Copies or downloads the whole visible conversation, from either view.
// Download name from the chat's title, e.g. "docurag-chat-hipaa-breach-deadlines.md".
// Deliberately no date or time in the name.
export function transcriptFileName(title: string, extension: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // drop accent marks: "café" -> "cafe"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
  return `docurag-chat${slug ? `-${slug}` : ""}.${extension}`;
}

export function ChatExport() {
  const { messages, activeTitle } = useChat();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function flash(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(null), 1800);
  }

  async function run(format: TranscriptFormat, kind: "copy" | "download") {
    setOpen(false);
    const transcript = buildTranscript(activeTitle, messages, format);
    if (kind === "copy") {
      try {
        await navigator.clipboard.writeText(transcript);
        flash(format === "markdown" ? "Copied as Markdown" : "Copied as plain text");
      } catch {
        flash("Couldn't copy");
      }
      return;
    }
    const blob = new Blob([transcript], { type: format === "markdown" ? "text/markdown" : "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = transcriptFileName(activeTitle, format === "markdown" ? "md" : "txt");
    link.click();
    URL.revokeObjectURL(url);
    flash("Downloaded");
  }

  return (
    <div className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      {open && <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />}
      <button
        type="button"
        disabled={messages.length === 0}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="glass relative z-20 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors duration-200 hover:text-accent active:scale-95 disabled:opacity-40"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V6a2 2 0 012-2h9" strokeLinecap="round" />
        </svg>
        <span aria-live="polite">{notice ?? "Copy chat"}</span>
      </button>
      <div
        inert={!open}
        className={`glass-menu absolute right-0 z-20 mt-2 flex w-52 origin-top-right flex-col rounded-xl p-1 transition duration-150 ease-out motion-reduce:transition-none ${
          open ? "scale-100 opacity-100" : "pointer-events-none scale-95 opacity-0"
        }`}
      >
        {ACTIONS.map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={() => void run(a.format, a.kind)}
            className="rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-accent/15 hover:text-accent"
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}
