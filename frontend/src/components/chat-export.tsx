"use client";

import { useState } from "react";
import { Icon } from "./icons";
import { Tooltip } from "./ui-controls";
import { API_URL, useChat, type Settings } from "./chat-context";
import { buildTranscript, type TranscriptFormat } from "./transcript";
import { copyWhen } from "./dates";

const ACTIONS: { label: string; format: TranscriptFormat; kind: "copy" | "download" }[] = [
  { label: "Copy as Markdown", format: "markdown", kind: "copy" },
  { label: "Copy as plain text", format: "plain", kind: "copy" },
  { label: "Download .md", format: "markdown", kind: "download" },
  { label: "Download .txt", format: "plain", kind: "download" },
];

// The visible conversation as the PDF export expects it.
// Times are written here, in the browser, as Settings > Date & time says, and
// sent only when "Times in copies and exports" is on; the server adds none itself.
function pdfMessages(messages: ReturnType<typeof useChat>["messages"], prefs: Settings) {
  return messages.map((m) => {
    const when = "at" in m ? copyWhen(m.at, prefs) : null;
    return m.role === "assistant"
      ? { role: "assistant", content: m.content, citations: m.citations, model: m.meta.reportedModel ?? m.meta.model, freeform: !!m.meta.freeform, when }
      : { role: m.role, content: m.content, when, ...(m.role === "user" && m.files ? { files: m.files } : {}) };
  });
}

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
  const { messages, activeTitle, prefs } = useChat();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function flash(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(null), 1800);
  }

  // Made by the API (selectable text, the app's typeface), then saved like the others.
  async function downloadPdf() {
    setOpen(false);
    try {
      const res = await fetch(`${API_URL}/export/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: activeTitle, messages: pdfMessages(messages, prefs), exported: copyWhen(Date.now(), prefs) }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = transcriptFileName(activeTitle, "pdf");
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      flash("Downloaded PDF");
    } catch {
      flash("Couldn't make the PDF");
    }
  }

  async function run(format: TranscriptFormat, kind: "copy" | "download") {
    setOpen(false);
    const transcript = buildTranscript(activeTitle, messages, format, prefs);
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
      <Tooltip label={notice ?? "Copy or download this chat"} show={!!notice} hidden={open}>
        <button
          type="button"
          disabled={messages.length === 0}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Copy or download this chat"
          onClick={() => setOpen((o) => !o)}
          className="glass relative z-20 flex h-9 w-9 items-center justify-center rounded-xl transition-colors duration-200 hover:text-accent active:scale-95 disabled:opacity-40"
        >
          <Icon name="share" />
        </button>
      </Tooltip>
      <span aria-live="polite" className="sr-only">
        {notice ?? ""}
      </span>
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
        <button
          type="button"
          onClick={() => void downloadPdf()}
          className="rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-accent/15 hover:text-accent"
        >
          Download .pdf
        </button>
      </div>
    </div>
  );
}
