"use client";

// Files added from the chat, shown as chips: click one to see the file in the
// page viewer (a PDF's first page, an image, or the start of a text file).
import { useState } from "react";

import { Icon } from "./icons";
import { PageViewer, type ViewTarget } from "./page-viewer";

export function FileChips({
  files,
  onRemove,
  align = "end",
  label = "Files added",
  status,
}: {
  files: string[];
  status?: Record<string, "new" | "same" | "changed">; // shown as "already in your library" or "updated"
  onRemove?: (name: string) => void; // shown only for files waiting to be sent
  align?: "start" | "end";
  label?: string;
}) {
  const [viewing, setViewing] = useState<ViewTarget | null>(null);
  if (files.length === 0) return null;
  return (
    <>
      <ul aria-label={label} className={`flex flex-wrap gap-1.5 ${align === "end" ? "justify-end" : "justify-start"}`}>
        {files.map((name) => (
          <li key={name} className="flex max-w-full items-center rounded-lg border border-muted-foreground/20 bg-muted-foreground/5 text-xs">
            <button
              type="button"
              onClick={() => setViewing({ source: name, page: 1, text: "", location: "the start of the file" })}
              title={`View ${name}`}
              aria-label={`View ${name}`}
              className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 hover:text-accent"
            >
              <span className="flex-shrink-0 text-accent">
                <Icon name="file" size={12} />
              </span>
              <span className="truncate">{name}</span>
              {status?.[name] === "same" && <span className="flex-shrink-0 text-muted-foreground">· already in your library</span>}
              {status?.[name] === "changed" && <span className="flex-shrink-0 text-muted-foreground">· updated in your library</span>}
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(name)}
                aria-label={`Remove ${name} from the next question`}
                title="Remove from the next question (it stays in your library)"
                className="mr-1 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </li>
        ))}
      </ul>
      {viewing && <PageViewer target={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
