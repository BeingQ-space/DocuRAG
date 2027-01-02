"use client";

// Top right: the selected model. Hovering, focusing, or clicking it shows its
// status; a local (Ollama) model can be put to sleep (unloaded, freeing its
// memory) or woken up (loaded ahead of the next question), and kept awake longer.
import { num } from "./locale";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { API_URL, PROVIDER_LABEL, useChat } from "./chat-context";
import { Icon } from "./icons";
import { useNetwork } from "./network";
import { announceSection } from "./ui-controls";

type Health = "checking" | "online" | "no-index" | "offline";
type Keep = "default" | "30m" | "2h" | "until-unloaded";
type Status = {
  provider: string;
  model: string;
  local: boolean;
  // local (Ollama)
  reachable?: boolean;
  reason?: string | null;
  installed?: boolean;
  loaded?: boolean;
  disk?: number;
  parameters?: string | null;
  quantization?: string | null;
  memory?: number;
  gpu_share?: number | null;
  context?: number | null;
  unloads_in?: number | null;
  keep?: Keep;
  // cloud
  usable?: boolean;
};

const DOT: Record<Health, string> = {
  checking: "bg-muted-foreground",
  online: "bg-accent",
  "no-index": "bg-amber-500",
  offline: "bg-red-500",
};
const KEEPS: [Keep, string][] = [["default", "5 min"], ["30m", "30 min"], ["2h", "2 h"], ["until-unloaded", "Until I say"]];

// When a status arrived (for the countdown); only ever called from effects and handlers.
const stamp = () => Date.now();
const gb = (n?: number) => (n ? `${num(n / 1e9, 1)} GB` : "");
function countdown(s: number) {
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function StatusBadge() {
  const { selection } = useChat();
  const [health, setHealth] = useState<Health>("checking");
  const { state: net } = useNetwork();
  const [status, setStatus] = useState<Status | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // A cloud model can't answer while internet access is off (local Ollama can).
  const blocked = health === "online" && !!selection && net?.internet === false && selection.provider !== "ollama";
  const key = selection ? `${selection.provider}|${selection.model}` : "";

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const res = await fetch(`${API_URL}/health`);
        const data = await res.json();
        if (!cancelled) setHealth(data.index_ready ? "online" : "no-index");
      } catch {
        if (!cancelled) setHealth("offline");
      }
    }
    void check();
    const timer = setInterval(check, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // The model's status: every 2 s while the card is open, every 10 s otherwise (for the dot).
  useEffect(() => {
    if (!selection) return;
    let cancelled = false;
    async function load() {
      try {
        const q = new URLSearchParams({ provider: selection!.provider, model: selection!.model });
        const res = await fetch(`${API_URL}/models/status?${q}`);
        if (!res.ok) throw new Error(String(res.status));
        const data: Status = await res.json();
        if (!cancelled) {
          setStatus(data);
          setFetchedAt(stamp());
          setNow(stamp());
        }
      } catch {
        if (!cancelled) setStatus(null);
      }
    }
    void load();
    const timer = setInterval(load, open ? 2000 : 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key, open, selection]);

  // The countdown ticks every second while the card is open.
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(stamp()), 1000);
    return () => clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    // Escape anywhere: a button that's disabled while it works drops focus to the page.
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function act(path: "load" | "unload" | "keep", keep?: Keep) {
    if (!selection) return;
    setBusy(path === "keep" ? `keep-${keep}` : path);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/models/ollama/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: selection.model, ...(keep ? { keep } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? String(res.status));
      setStatus(data);
      setFetchedAt(stamp());
      setNow(stamp());
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work");
    } finally {
      setBusy(null);
    }
  }

  const label = {
    checking: "Checking API...",
    online: selection ? selection.model : "Online",
    "no-index": "No documents indexed",
    offline: "API offline",
  }[health];
  const local = status?.local === true;
  const awake = local && status?.loaded === true;
  const asleep = local && status?.installed === true && !status?.loaded;
  const left = awake && status?.unloads_in != null && status.unloads_in >= 0 ? Math.max(0, status.unloads_in - Math.floor((now - fetchedAt) / 1000)) : null;
  const dot = blocked ? "bg-amber-500" : health === "online" && asleep ? "border border-muted-foreground bg-transparent" : DOT[health];
  const stateWord = !status
    ? null
    : local
      ? !status.reachable
        ? "Ollama isn't reachable"
        : !status.installed
          ? "Not installed in Ollama"
          : awake
            ? status.gpu_share != null && status.gpu_share < 0.99
              ? `Awake, ${Math.round(status.gpu_share * 100)}% on the GPU`
              : "Awake, on the GPU"
            : "Asleep"
      : status.usable
        ? "Ready"
        : (status.reason ?? "Not available");

  const enter = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setOpen(true), 250);
  };
  const leave = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setOpen(false), 250);
  };

  return (
    <div
      ref={boxRef}
      className="relative"
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}${stateWord ? `, ${stateWord}` : ""}. Show the model's status.`}
        title={blocked ? `${selection?.model} needs internet access, which is off. Choose a local model, or turn access on in Settings > Privacy.` : undefined}
        onClick={() => setOpen((v) => !v)}
        className="glass flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold"
      >
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />
        {label}
        {blocked && <span className="sr-only">: needs internet access, which is off</span>}
      </button>

      {open && selection && health !== "offline" && (
        <div role="dialog" aria-label="Model status" className="glass-menu menu-solid absolute right-0 top-full z-40 mt-2 flex w-80 flex-col gap-3 rounded-2xl p-4">
          <div className="flex items-start gap-3">
            <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${awake || status?.usable ? "bg-accent/15 text-accent" : "well text-muted-foreground"}`}>
              <Icon name={local ? (awake ? "sun" : "moon") : "globe"} size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{selection.model}</p>
              <p className="text-xs text-muted-foreground">
                {(PROVIDER_LABEL[selection.provider] ?? selection.provider).replace(/\s*\(local\)$/, "")}, {local || selection.provider === "ollama" ? "on this machine" : "in the cloud"}
              </p>
            </div>
          </div>

          <p className={`rounded-xl px-3 py-2 text-sm font-semibold ${awake || status?.usable ? "bg-accent/10 text-accent" : status && (!status.reachable && local || (!local && !status.usable)) ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "well"}`}>
            {stateWord ?? "Checking..."}
            {asleep && <span className="block text-xs font-normal text-muted-foreground">It loads on the next question, which then takes a few seconds longer.</span>}
          </p>

          {local && status?.installed && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              {awake && (
                <>
                  <dt className="text-muted-foreground">Memory</dt>
                  <dd className="text-right font-semibold tabular-nums">{gb(status.memory)}</dd>
                  <dt className="text-muted-foreground">Sleeps</dt>
                  <dd className="text-right font-semibold tabular-nums">
                    {status.unloads_in === -1 ? "when you say" : left !== null ? `in ${countdown(left)}` : ""}
                  </dd>
                  {status.context ? (
                    <>
                      <dt className="text-muted-foreground">Context</dt>
                      <dd className="text-right font-semibold tabular-nums">{num(status.context)} tokens</dd>
                    </>
                  ) : null}
                </>
              )}
              <dt className="text-muted-foreground">Model</dt>
              <dd className="text-right font-semibold">{[status.parameters, status.quantization].filter(Boolean).join(", ")}</dd>
              <dt className="text-muted-foreground">On disk</dt>
              <dd className="text-right font-semibold tabular-nums">{gb(status.disk)}</dd>
            </dl>
          )}

          {local && status?.installed && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Keep awake after use</p>
                <div role="radiogroup" aria-label="Keep awake after use" className="well grid grid-cols-4 gap-0.5 rounded-xl p-0.5">
                  {KEEPS.map(([k, name]) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={status.keep === k}
                      disabled={busy !== null}
                      onClick={() => void act("keep", k)}
                      className={`rounded-lg px-1 py-1.5 text-[11px] transition-colors ${status.keep === k ? "bg-accent font-bold text-on-accent" : "font-semibold text-muted-foreground hover:text-foreground"}`}
                    >
                      {busy === `keep-${k}` ? "..." : name}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act(awake ? "unload" : "load")}
                className="flex items-center gap-3 rounded-xl bg-accent px-3 py-2.5 text-left text-on-accent disabled:opacity-60"
              >
                <Icon name={awake ? "moon" : "sun"} size={16} />
                <span className="flex-1">
                  <span className="block text-sm font-semibold">
                    {busy === "load" ? "Waking up..." : busy === "unload" ? "Going to sleep..." : awake ? "Sleep now" : "Wake up now"}
                  </span>
                  <span className="block text-[11px] opacity-85">
                    {awake ? `Unloads it, freeing ${gb(status.memory)} of memory` : "Loads it so the next answer starts faster"}
                  </span>
                </span>
              </button>
            </>
          )}

          {!local && status && (
            <p className="text-xs text-muted-foreground">
              Each question goes to {PROVIDER_LABEL[selection.provider] ?? selection.provider}&rsquo;s servers, with the passages it needs.{" "}
              {status.reason === "Internet access is off" ? (
                <Link href="/settings#section-privacy" onClick={() => { setOpen(false); announceSection("privacy"); }} className="font-semibold text-accent">
                  Internet access is in Settings
                </Link>
              ) : (
                <Link href="/insights#section-ins-network" onClick={() => { setOpen(false); announceSection("ins-network"); }} className="font-semibold text-accent">
                  See what was sent
                </Link>
              )}
            </p>
          )}
          {error && <p className="text-xs text-amber-700 dark:text-amber-400">{error}</p>}
        </div>
      )}
    </div>
  );
}
