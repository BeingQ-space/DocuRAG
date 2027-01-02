"use client";

// The source page viewer: a cited passage shown where it came from. A PDF's
// page as a picture with the passage marked, an image as it is, or the text
// around the passage in other files.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { API_URL } from "./access";
import { Icon } from "./icons";
import { scrollWithin } from "./scroll";

type Box = { left: number; top: number; width: number; height: number };
type View =
  | { kind: "pdf" | "image"; page: number; pages: number; width: number; height: number; image: string; boxes: Box[]; found: boolean }
  | { kind: "text"; parts: { text: string; mark: boolean }[]; found: boolean; cut_start: boolean; cut_end: boolean };

export type ViewTarget = { source: string; page: string | number; text: string; location?: string };

export function PageViewer({ target, onClose }: { target: ViewTarget; onClose: () => void }) {
  const [page, setPage] = useState<number>(Number(target.page) || 1);
  const [view, setView] = useState<View | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [tries, setTries] = useState(0); // bumped to ask again with the password
  const closeRef = useRef<HTMLButtonElement>(null);
  const firstMark = useRef<HTMLElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/documents/${encodeURIComponent(target.source)}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page, text: target.text, ...(password ? { password } : {}) }),
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status === 423) {
          setLocked(true);
          setProblem(null);
          return;
        }
        if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : `It couldn't be shown (${res.status}).`);
        setLocked(false);
        setProblem(null);
        setView(body);
      })
      .catch((e) => !cancelled && setProblem(e instanceof Error ? e.message : "It couldn't be shown."));
    return () => {
      cancelled = true;
    };
    // the password is sent when the person asks (tries), not on every keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.source, target.text, page, tries]);

  // Bring the passage into view once it's drawn.
  useEffect(() => {
    if (view?.found) setTimeout(() => scrollWithin(firstMark.current, "center"), 50);
  }, [view]);

  const paged = view && view.kind === "pdf" && view.pages > 1;
  // In a portal: a glass (backdrop-filter) ancestor would otherwise trap the fixed overlay inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${target.source}, ${view && view.kind !== "text" ? `page ${view.page}` : (target.location ?? "")}`}
        onClick={(e) => e.stopPropagation()}
        className="glass-menu flex max-h-full w-full max-w-4xl flex-col gap-3 rounded-2xl p-4"
      >
        <div className="flex items-center gap-3">
          <span className="text-accent">
            <Icon name="file" size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={target.source}>{target.source}</p>
            <p className="text-xs text-muted-foreground">
              {view && view.kind !== "text" ? `Page ${view.page}${view.kind === "pdf" ? ` of ${view.pages}` : ""}` : (target.location ?? "")}
              {view && (view.found ? ", the passage is marked" : view.kind === "image" ? ", read with OCR, so nothing is marked" : ", the passage isn't marked on this page")}
            </p>
          </div>
          {paged && (
            <span className="flex items-center gap-1">
              <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((n) => n - 1)} className="rounded-lg p-1.5 hover:bg-muted-foreground/10 disabled:opacity-40">
                <span className="block rotate-90"><Icon name="chevron" size={14} /></span>
              </button>
              <button type="button" aria-label="Next page" disabled={!!view && view.kind === "pdf" && page >= view.pages} onClick={() => setPage((n) => n + 1)} className="rounded-lg p-1.5 hover:bg-muted-foreground/10 disabled:opacity-40">
                <span className="block -rotate-90"><Icon name="chevron" size={14} /></span>
              </button>
              {page !== (Number(target.page) || 1) && (
                <button type="button" onClick={() => setPage(Number(target.page) || 1)} className="rounded-lg px-2 py-1 text-xs font-semibold text-accent hover:bg-muted-foreground/10">
                  Back to the passage
                </button>
              )}
            </span>
          )}
          <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-xl">
          {locked ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setTries((n) => n + 1);
              }}
              className="flex flex-col gap-2 p-2 text-sm"
            >
              <p>This PDF needs its password to show the page. It&apos;s used for this view only and not kept.</p>
              <div className="flex gap-2">
                <input type="password" aria-label="The PDF's password" value={password} onChange={(e) => setPassword(e.target.value)} className="well min-w-0 flex-1 rounded-lg px-3 py-2" autoFocus />
                <button type="submit" disabled={!password} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">Show it</button>
              </div>
              <p className="text-xs text-muted-foreground">The passage itself:</p>
              <p className="whitespace-pre-wrap text-xs text-muted-foreground">{target.text}</p>
            </form>
          ) : problem ? (
            <p role="alert" className="p-2 text-sm text-red-500">{problem}</p>
          ) : !view ? (
            <p className="p-2 text-sm text-muted-foreground">Loading...</p>
          ) : view.kind === "text" ? (
            <div className="well whitespace-pre-wrap rounded-xl p-4 text-sm leading-relaxed">
              {view.cut_start && <span className="text-muted-foreground">…</span>}
              {view.parts.map((p, i) =>
                p.mark ? (
                  <mark key={i} ref={(el) => { if (el && !firstMark.current) firstMark.current = el; }} className="rounded bg-accent/30 px-0.5 text-foreground">
                    {p.text}
                  </mark>
                ) : (
                  <span key={i}>{p.text}</span>
                )
              )}
              {view.cut_end && <span className="text-muted-foreground">…</span>}
            </div>
          ) : (
            <div className="relative mx-auto w-full" style={{ aspectRatio: `${view.width} / ${view.height}` }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a page rendered on this machine, as a data URL */}
              <img src={view.image} alt={`${target.source}, page ${view.page}`} className="absolute inset-0 h-full w-full rounded-lg bg-white" />
              {view.boxes.map((b, i) => (
                <span
                  key={i}
                  ref={(el) => { if (el && i === 0) firstMark.current = el; }}
                  aria-hidden="true"
                  className="absolute rounded-sm bg-accent/30 ring-1 ring-accent/70"
                  style={{ left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
