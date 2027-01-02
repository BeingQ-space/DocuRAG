"use client";

// The network guard in the app: the Internet access switch (Settings > Privacy),
// the header indicator, and the Network card (Insights), all from GET /network.
import { num } from "./locale";
import Link from "next/link";
import { getDomain } from "tldts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { API_URL, useChat, type Settings } from "./chat-context";
import { copyWhen, formatWhen } from "./dates";
import { Icon } from "./icons";
import { Panel, Popover, Segmented, SwitchRow, useDisarm } from "./ui-controls";

type Message = { role: string; text: string; cut: boolean };
export type NetEvent = {
  id: number;
  at: number;
  kind: "connection" | "lookup" | "request" | "incoming" | "setting";
  status: "allowed" | "blocked" | "refused";
  host: string | null;
  address: string | null;
  port: number | null;
  purpose: string | null;
  detail: { messages?: Message[]; from?: string; path?: string; instructions?: string } | null;
  size: number | null;
};
type OutsideNow = { address: string; host: string | null; what: string | null; state: string; logged: boolean };
export type Rule = "allow" | "block";
export type NetState = {
  internet: boolean;
  guard: boolean;
  policy?: Rule; // what happens to destinations no rule covers (older servers: allow)
  rules?: Record<string, Rule>; // destination -> allow or block (covers everything under it)
  connections: number;
  blocked: number;
  requests: number;
  refused_incoming: number;
  events: NetEvent[];
  os: { listening: string[]; outside: OutsideNow[]; error?: string };
};

// One shared network state for the whole app: a single poller (while anything
// on screen uses it), and a change from the switch reaches every component at once.
type Snapshot = { state: NetState | null; error: boolean };
let shared: Snapshot = { state: null, error: false };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function publish(next: Snapshot) {
  shared = next;
  listeners.forEach((l) => l());
}

async function refresh() {
  try {
    const res = await fetch(`${API_URL}/network`);
    if (!res.ok) throw new Error(String(res.status));
    publish({ state: await res.json(), error: false });
  } catch {
    publish({ state: shared.state, error: true });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    void refresh();
    timer = setInterval(refresh, 5000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const snapshot = () => shared;

export async function setInternet(internet: boolean) {
  try {
    const res = await fetch(`${API_URL}/network`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ internet }),
    });
    if (!res.ok) throw new Error(String(res.status));
    publish({ state: await res.json(), error: false });
  } catch {
    publish({ state: shared.state, error: true });
  }
}

// Adds, changes, or (with null) removes a rule; returns an error sentence, or null.
export async function setRule(target: string, action: Rule | null): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/network/rules/${encodeURIComponent(target)}`, {
      method: action ? "PUT" : "DELETE",
      headers: { "Content-Type": "application/json" },
      ...(action ? { body: JSON.stringify({ action }) } : {}),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return typeof body.detail === "string" ? body.detail : `Couldn't save the rule (${res.status}).`;
    publish({ state: body, error: false });
    return null;
  } catch {
    return "The API isn't reachable.";
  }
}

export async function setPolicy(policy: Rule) {
  try {
    const res = await fetch(`${API_URL}/network/policy`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ policy }),
    });
    if (!res.ok) throw new Error(String(res.status));
    publish({ state: await res.json(), error: false });
  } catch {
    publish({ state: shared.state, error: true });
  }
}

// The rule that covers a host, most specific first (api.example.com, then example.com), like the server.
export function ruleFor(host: string, rules: Record<string, Rule> = {}): string | null {
  const name = host.toLowerCase();
  if (rules[name]) return name;
  if (/^[\d.]+$/.test(name) || name.includes(":")) return null;
  const labels = name.split(".");
  for (let i = 1; i < labels.length - 1; i++) {
    const parent = labels.slice(i).join(".");
    if (rules[parent]) return parent;
  }
  return null;
}

export function useNetwork() {
  const { state, error } = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { state, error, setInternet };
}


const isLocalAddress = (a: string) => a.startsWith("127.") || a.startsWith("::1") || a.startsWith("[::1]");

// Header: "Online" or "Offline" with this session's outside activity. Opens a
// compact summary: the switch, counts, the latest events, and a way to the Network view.
export function NetworkIndicator() {
  const { prefs } = useChat();
  const { state } = useNetwork();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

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

  if (!state) return null;
  const activity = state.connections + state.requests;
  const title = state.internet
    ? `Internet access on: ${state.connections} outside connection${state.connections === 1 ? "" : "s"} and ${state.requests} cloud request${state.requests === 1 ? "" : "s"} this session${state.blocked ? `, ${state.blocked} blocked` : ""}.`
    : `Internet access off: DocuRAG refuses every connection outside this machine${state.blocked ? ` (${state.blocked} refused so far)` : ""}.`;
  const listeningLocal = state.os.listening.length > 0 && state.os.listening.every(isLocalAddress);
  const recent = state.events.filter((e) => e.kind !== "setting").slice(0, 3);

  return (
    <div
      ref={boxRef}
      className="relative"
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${state.internet ? "Online" : "Offline"}. ${title} Show the network summary.`}
        title={title}
        onClick={() => {
          setOpenedAt(Date.now());
          setOpen((v) => !v);
        }}
        className="glass flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors duration-200"
      >
        <span className={state.internet ? "text-accent" : "text-muted-foreground"}>
          <Icon name={state.internet ? "globe" : "globe-off"} size={15} />
        </span>
        <span>{state.internet ? "Online" : "Offline"}</span>
        {state.internet && activity > 0 && (
          <span className="rounded-full bg-accent/15 px-1.5 text-[11px] tabular-nums text-accent">{activity}</span>
        )}
        {state.blocked > 0 && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />}
        <span aria-hidden="true" className={`text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
          <Icon name="chevron" size={12} />
        </span>
      </button>

      {open && (
        <div role="dialog" aria-label="Network summary" className="glass-menu menu-solid absolute right-0 top-full z-40 mt-2 flex w-80 flex-col gap-3 rounded-2xl p-4">
          <div className="flex items-center gap-3">
            <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${state.internet ? "bg-accent/15 text-accent" : "well text-muted-foreground"}`}>
              <Icon name={state.internet ? "globe" : "globe-off"} size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Internet access</p>
              <p className="text-xs text-muted-foreground">{state.internet ? "Outside connections are logged" : "Nothing leaves this machine"}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.internet}
              aria-label="Internet access"
              onClick={() => void setInternet(!state.internet)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors duration-200 ${state.internet ? "bg-accent" : "bg-muted-foreground/30"}`}
            >
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${state.internet ? "translate-x-[22px]" : "translate-x-0.5"}`} />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[
              ["Connections", state.connections, "Outside connections this session"],
              ["Requests", state.requests, "Requests to cloud models this session"],
              ["Blocked", state.blocked, "Connections and lookups refused this session"],
            ].map(([label, value, hint]) => (
              <div key={label as string} title={hint as string} className="well rounded-lg px-2 py-1.5">
                <p className="truncate text-[11px] text-muted-foreground">{label}</p>
                <p className="text-base font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-muted-foreground">Latest</p>
            {recent.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing has left this machine this session.</p>
            ) : (
              recent.map((e) => {
                const look = eventLook(e, prefs.showConnectionAddresses);
                return (
                  <p key={e.id} className="flex items-center gap-2 text-xs">
                    <span className={`flex-shrink-0 ${look.tone}`}>
                      <Icon name={look.icon} size={13} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{look.title}</span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">{openedAt === null ? "" : formatWhen(e.at, prefs, openedAt)}</span>
                  </p>
                );
              })
            )}
          </div>

          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Listening on
            {state.os.listening.map((a) => (
              <span key={a} className="well rounded px-1 font-mono tabular-nums text-foreground">{a}</span>
            ))}
            {state.os.listening.length > 0 && (
              <span className={listeningLocal ? "font-semibold text-accent" : "font-semibold text-amber-600 dark:text-amber-400"}>
                {listeningLocal ? "this machine only" : "reachable from your network"}
              </span>
            )}
          </p>

          <Link
            href="/network"
            onClick={() => setOpen(false)}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-on-accent"
          >
            Open the Network tab
            <Icon name="arrow-out" size={13} />
          </Link>
        </div>
      )}
    </div>
  );
}

// Settings > Privacy: the switch, with a live summary.
export function InternetSwitch() {
  const { state, error, setInternet } = useNetwork();
  return (
    <div className="flex flex-col gap-2">
      <SwitchRow
        label="Internet access"
        checked={state?.internet ?? true}
        onChange={(v) => void setInternet(v)}
        hint="Off: DocuRAG's server refuses every connection outside this machine, at the network level. Cloud models and model downloads stop working; local models and everything else keep working."
      />
      <p className="text-xs text-muted-foreground">
        {error || !state ? (
          "Start the API to change this."
        ) : (
          <>
            {state.internet
              ? `This session: ${state.connections} outside connection${state.connections === 1 ? "" : "s"}, ${state.requests} cloud request${state.requests === 1 ? "" : "s"}, ${state.blocked} blocked. `
              : `Nothing leaves this machine${state.blocked ? `; ${state.blocked} attempt${state.blocked === 1 ? "" : "s"} refused so far` : ""}. `}
            <Link href="/network" className="font-semibold text-accent">
              See every connection in the Network tab
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

function eventLook(e0: NetEvent, show = true): { icon: string; tone: string; title: string } {
  const e = show ? e0 : { ...e0, host: showAddress(e0.host, false) || null };
  if (e.kind === "request") return { icon: "arrow-out", tone: "text-accent", title: e.purpose ?? "Sent to a cloud model" };
  if (e.kind === "setting") return { icon: "switch", tone: "text-muted-foreground", title: e.purpose ?? "Setting changed" };
  if (e.kind === "incoming")
    return e.status === "refused"
      ? { icon: "arrow-in", tone: "text-amber-600 dark:text-amber-400", title: e.purpose ?? "Incoming request refused" }
      : { icon: "arrow-in", tone: "text-muted-foreground", title: e.purpose ?? "Incoming request" };
  if (e.status === "blocked") {
    const what = e.purpose ?? (e.kind === "lookup" ? `looking up ${e.host}` : `connecting to ${e.host}`);
    const rule = (e.detail as { rule?: string; policy?: string } | null)?.rule;
    const byDefault = (e.detail as { policy?: string } | null)?.policy === "block";
    const why = rule ? `Blocked by your rule for ${rule}` : byDefault ? "Blocked: not on your allowed list" : "Blocked";
    return { icon: "blocked", tone: "text-amber-600 dark:text-amber-400", title: `${why}: ${what}` };
  }
  return { icon: "arrow-out", tone: "text-accent", title: e.purpose ?? `Connected to ${e.host}` };
}

// DocuRAG's own instructions to the model: closed by default (the same for every
// request, and not about your data), opened on demand.
function Instructions({ m, whose }: { m: Message; whose?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-dashed border-muted-foreground/25 bg-muted-foreground/5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-[11px] font-semibold text-muted-foreground hover:text-foreground"
      >
        <Icon name="lock" size={12} />
        <span className="flex-1">
          {whose === "replaced" ? "Your instructions to the model" : whose === "added" ? "DocuRAG\u2019s instructions, plus yours" : "DocuRAG\u2019s instructions to the model"}, {num(m.text.length)} characters
        </span>
        <span className={`transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
          <Icon name="chevron" size={12} />
        </span>
      </button>
      {open && <p className="max-h-56 overflow-auto whitespace-pre-wrap px-2.5 pb-2.5 text-xs leading-relaxed">{m.text}</p>}
    </div>
  );
}

// A download of the log; times only when Settings > Date & time says so.
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportable(state: NetState, prefs: Settings) {
  const events = [...state.events].reverse().map((e, i) => ({
    order: i + 1,
    ...(copyWhen(e.at, prefs) ? { time: copyWhen(e.at, prefs) } : {}),
    kind: e.kind,
    status: e.status,
    purpose: e.purpose,
    destination: e.host ? (prefs.showConnectionAddresses || !isAddress(e.host) ? `${e.host}${e.port ? `:${e.port}` : ""}` : "hidden address") : null,
    address: prefs.showConnectionAddresses ? e.address : e.address ? "hidden address" : null,
    characters_sent: e.size,
    detail: e.detail && !prefs.showConnectionAddresses && "from" in e.detail ? { ...e.detail, from: showAddress(e.detail.from, false) } : e.detail,
  }));
  return { internet_access: state.internet ? "on" : "off", connections: state.connections, cloud_requests: state.requests,
    blocked: state.blocked, incoming_refused: state.refused_incoming, listening: state.os.listening, events };
}

function asMarkdown(state: NetState, prefs: Settings): string {
  const x = exportable(state, prefs);
  const lines = ["# DocuRAG network activity", "", `Internet access: ${x.internet_access}. Connections: ${x.connections}. Cloud requests: ${x.cloud_requests}. Blocked: ${x.blocked}. Incoming refused: ${x.incoming_refused}.`, "",
    `Listening on: ${x.listening.join(", ") || "nothing in this process"}.`, "", prefs.timesInCopies ? "Oldest first." : "Oldest first; times are left out (Settings > Date & time).", ""];
  for (const e of x.events) {
    lines.push(`## ${e.order}. ${e.purpose ?? e.kind} (${e.status})`, "");
    if ("time" in e) lines.push(`Time: ${e.time}`, "");
    if (e.destination) lines.push(`Destination: ${e.destination}${e.address ? ` (${e.address})` : ""}`, "");
    if (e.characters_sent != null) lines.push(`Characters sent: ${num(e.characters_sent)}`, "");
    for (const m of e.detail?.messages ?? []) lines.push(`${m.role === "system" ? "Instructions" : m.role === "human" ? "Question and passages" : m.role === "ai" ? "Earlier answer" : m.role}:`, "", "```", m.text, "```", "");
    if (e.detail?.path) lines.push(`Request: ${e.detail.path} from ${e.detail.from || "an unknown address"}`, "");
  }
  return lines.join("\n");
}

async function clearLog() {
  try {
    const res = await fetch(`${API_URL}/network/log`, { method: "DELETE" });
    if (!res.ok) throw new Error(String(res.status));
    publish({ state: await res.json(), error: false });
  } catch {
    publish({ state: shared.state, error: true });
  }
}

// Card header: download the log (text or data), and clear it (asks once more first).
function LogActions({ state }: { state: NetState }) {
  const { prefs } = useChat();
  const [confirm, setConfirm] = useState(false);
  useDisarm(confirm, () => setConfirm(false));
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 4000);
    return () => clearTimeout(t);
  }, [confirm]);
  const empty = state.events.length === 0;
  return (
    <>
      <Popover icon="download" label="Download the network log">
        {(close) => (
          <div className="flex flex-col gap-0.5">
            {[
              ["As text (.md)", () => download("docurag-network-activity.md", asMarkdown(state, prefs), "text/markdown")],
              ["As data (.json)", () => download("docurag-network-activity.json", JSON.stringify(exportable(state, prefs), null, 2), "application/json")],
            ].map(([label, run]) => (
              <button
                key={label as string}
                type="button"
                disabled={empty}
                onClick={() => {
                  (run as () => void)();
                  close();
                }}
                className="rounded-lg px-3 py-2 text-left text-sm enabled:hover:bg-accent/15 enabled:hover:text-accent disabled:opacity-40"
              >
                {label as string}
              </button>
            ))}
            <p className="px-3 pt-1 text-[11px] text-muted-foreground">{empty ? "Nothing to download yet." : prefs.timesInCopies ? "With times, as Settings > Date & time says." : "Without times (Settings > Date & time)."}</p>
          </div>
        )}
      </Popover>
      {confirm ? (
        <button
          type="button"
          data-armed
          onClick={() => {
            setConfirm(false);
            void clearLog();
          }}
          className="rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400"
        >
          Clear the log?
        </button>
      ) : (
        <button
          type="button"
          disabled={empty}
          onClick={() => setConfirm(true)}
          aria-label="Clear the network log"
          title="Clear the network log"
          className="rounded-lg p-1.5 text-muted-foreground transition-colors enabled:hover:bg-muted-foreground/10 enabled:hover:text-foreground disabled:opacity-40"
        >
          <Icon name="trash" />
        </button>
      )}
    </>
  );
}

function EventRow({ e, now }: { e: NetEvent; now: number | null }) {
  const { prefs } = useChat();
  const [open, setOpen] = useState(false);
  const look = eventLook(e, prefs.showConnectionAddresses);
  const where = e.kind === "request" ? null : e.host ? `${showAddress(e.host, prefs.showConnectionAddresses)}${e.port && (prefs.showConnectionAddresses || !isAddress(e.host)) ? `:${e.port}` : ""}${e.kind === "lookup" ? ", name lookup" : ""}` : null;
  const expandable = (e.kind === "request" && !!e.detail?.messages?.length) || (e.kind === "incoming" && !!e.detail);
  return (
    <li className={`rounded-xl ${e.status === "blocked" || e.status === "refused" ? "bg-amber-500/5" : ""}`}>
      <button
        type="button"
        disabled={!expandable}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={expandable ? open : undefined}
        className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left enabled:hover:bg-muted-foreground/5"
      >
        <span className={`mt-0.5 flex-shrink-0 ${look.tone}`}>
          <Icon name={look.icon} size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{look.title}</span>
          <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <span className="truncate">
              {[where, e.size != null ? `${num(e.size)} characters sent` : null, expandable ? (open ? "Hide details" : e.kind === "request" ? "Show what was sent" : "Show details") : null]
                .filter(Boolean)
                .join(", ")}
            </span>
            {expandable && (
              <span aria-hidden="true" className={`flex-shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
                <Icon name="chevron" size={12} />
              </span>
            )}
          </span>
        </span>
        <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground">{now === null ? "" : formatWhen(e.at, prefs, now)}</span>
      </button>
      {open && e.kind === "request" && (
        <div className="flex flex-col gap-2 px-2.5 pb-3">
          {e.detail?.messages?.map((m, i) =>
            m.role === "system" ? (
              <Instructions key={i} m={m} whose={e.detail?.instructions} />
            ) : (
              <div key={i} className="well rounded-lg p-2.5">
                <p className="mb-1 text-[11px] font-semibold text-muted-foreground">{m.role === "human" ? "You (and the passages)" : m.role === "ai" ? "Earlier answer" : m.role}</p>
                <p className="max-h-56 overflow-auto whitespace-pre-wrap text-xs leading-relaxed">{m.text}{m.cut ? " [shortened in this view]" : ""}</p>
              </div>
            )
          )}
        </div>
      )}
      {open && e.kind === "incoming" && (
        <p className="px-2.5 pb-3 text-xs text-muted-foreground">From {showAddress(e.detail?.from, prefs.showConnectionAddresses) || "an unknown address"}, for {e.detail?.path}</p>
      )}
    </li>
  );
}

// Insights: everything the guard saw, plus what the operating system reports right now.
// Friendly names for common destinations.
const HOST_NAMES: Record<string, string> = {
  anthropic: "Anthropic", openai: "OpenAI", google: "Google", mistral: "Mistral", groq: "Groq",
  "huggingface.co": "Hugging Face", "registry.ollama.ai": "Ollama library", "api.anthropic.com": "Anthropic",
};
const hostName = (h: string) => HOST_NAMES[h] ?? HOST_NAMES[h.replace(/^www\./, "")] ?? h.replace(/^www\./, "");

// An IP address (v4 or v6, with or without a port), as opposed to a name.
export function isAddress(value: string): boolean {
  const v = value.trim().replace(/^\[([^\]]+)\](?::\d+)?$/, "$1");
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(v)) return true;
  return /^[0-9a-f:.%]+$/i.test(v) && (v.match(/:/g) ?? []).length >= 2;
}

// Addresses hidden with the eye become "hidden address"; names stay (they aren't personal).
export function showAddress(value: string | null | undefined, show: boolean): string {
  if (!value) return "";
  return show || !isAddress(value) ? value : "hidden address";
}

// The parent domain a host belongs to (storage.googleapis.com -> googleapis.com),
// from the public suffix list bundled with the app, so nothing is looked up online
// and a.co.uk and b.co.uk stay apart. Addresses are their own group.
export function parentOf(host: string): string {
  if (!host || /^[\d.]+$/.test(host) || host.includes(":")) return host;
  return getDomain(host) ?? host;
}
const isLocalHost = (h: string) => isLocalAddress(h) || h === "localhost";

// A map of where DocuRAG connected this session: this Mac in the middle, each
// outside destination around it, links as thick as they were busy.
function NetworkMap({ state, events }: { state: NetState; events: NetEvent[] }) {
  const { prefs } = useChat();
  const [picked, setPicked] = useState<string | null>(null); // a destination clicked or chosen with the keyboard
  const groups = new Map<string, { name: string; count: number; blocked: number; hosts: Set<string> }>();
  for (const e of events) {
    if (e.kind === "setting" || e.kind === "incoming") continue;
    const host = e.host ?? e.address;
    if (!host || isLocalHost(host)) continue;
    const name = showAddress(hostName(parentOf(host)), prefs.showConnectionAddresses);
    const g = groups.get(name) ?? { name, count: 0, blocked: 0, hosts: new Set<string>() };
    g.count++;
    g.hosts.add(showAddress(host, prefs.showConnectionAddresses));
    if (e.status !== "allowed") g.blocked++;
    groups.set(name, g);
  }
  const all = [...groups.values()].sort((a, b) => b.count - a.count);
  const nodes = all.slice(0, 8);
  const more = all.length - nodes.length;
  const W = 560, H = 300, cx = W / 2, cy = H / 2;
  const summary = all.length
    ? `This session, DocuRAG connected to ${all.length} outside destination${all.length === 1 ? "" : "s"}: ${all.map((g) => `${g.name} (${g.count}${g.blocked ? `, ${g.blocked} blocked` : ""})`).join(", ")}.`
    : state.internet
      ? "Nothing has left this Mac this session."
      : "Internet access is off: everything stays on this Mac.";
  return (
    <figure className="well flex flex-col gap-2 rounded-xl p-3">
      <figcaption className="flex items-center justify-between text-xs">
        <span className="font-semibold">Where connections went</span>
        <span className="text-muted-foreground">this session</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="h-auto w-full">
        <circle cx={cx} cy={cy} r={62} fill="none" stroke="currentColor" strokeDasharray="4 5" className="text-muted-foreground/50" />
        <text x={cx} y={cy - 70} textAnchor="middle" className="fill-muted-foreground text-[11px]">This Mac</text>
        {nodes.map((g, i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / nodes.length + (nodes.length === 1 ? 0 : Math.PI / nodes.length);
          const x = cx + Math.cos(a) * 205, y = cy + Math.sin(a) * 110;
          const width = 1.5 + Math.min(6, Math.log2(g.count + 1) * 1.6);
          const onlyBlocked = g.blocked === g.count;
          return (
            <g
              key={g.name}
              role="button"
              tabIndex={0}
              aria-pressed={picked === g.name}
              aria-label={`${g.name}: ${g.count} connection${g.count === 1 ? "" : "s"}${g.blocked ? `, ${g.blocked} blocked` : ""}. Show its full name.`}
              onClick={() => setPicked(picked === g.name ? null : g.name)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  setPicked(picked === g.name ? null : g.name);
                }
              }}
              className="cursor-pointer outline-none [&:focus-visible_rect]:stroke-[3px]"
            >
              <title>{g.name}</title>
              <line x1={cx + Math.cos(a) * 36} y1={cy + Math.sin(a) * 36} x2={x} y2={y} stroke="currentColor" strokeWidth={width} strokeLinecap="round"
                strokeDasharray={onlyBlocked ? "6 6" : undefined} className={onlyBlocked ? "text-amber-500" : "text-accent"} opacity={0.85} />
              <g transform={`translate(${x} ${y})`}>
                <rect x={-64} y={-15} width={128} height={30} rx={15} fill="rgb(var(--panel))" stroke="currentColor" className={onlyBlocked ? "text-amber-500" : "text-accent"} />
                <text x={-8} y={4} textAnchor="middle" className="fill-foreground text-[12px] font-semibold">{g.name.length > 14 ? g.name.slice(0, 13) + "\u2026" : g.name}</text>
                <text x={50} y={4} textAnchor="end" className={`text-[11px] font-semibold tabular-nums ${onlyBlocked ? "fill-amber-600" : "fill-accent"}`}>{g.count}</text>
                {g.blocked > 0 && !onlyBlocked && (
                  <text x={0} y={31} textAnchor="middle" className="fill-amber-600 text-[11px] font-semibold">{g.blocked} blocked</text>
                )}
              </g>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={34} className="fill-accent" />
        <text x={cx} y={cy + 4} textAnchor="middle" className="fill-on-accent text-[12px] font-bold">DocuRAG</text>
        {!all.length && (
          <text x={cx} y={cy + 100} textAnchor="middle" className="fill-muted-foreground text-[12px]">{summary}</text>
        )}
      </svg>
      {picked && groups.get(picked) && (
        <p aria-live="polite" className="break-all text-xs">
          <span className="font-semibold">{picked}</span>
          <span className="text-muted-foreground">
            {`: ${groups.get(picked)!.count} connection${groups.get(picked)!.count === 1 ? "" : "s"}${
              groups.get(picked)!.blocked ? `, ${groups.get(picked)!.blocked} blocked` : ", all allowed"
            }, to ${[...groups.get(picked)!.hosts].join(", ")}`}
          </span>
        </p>
      )}
      {all.length > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-accent" /> allowed</span>
          {all.some((g) => g.blocked) && <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 rounded border-t-2 border-dashed border-amber-500" /> blocked</span>}
          <span>Thicker links: more connections. Point at or click a destination for its full name.</span>
          {more > 0 && <span>{more} more in the list below.</span>}
        </p>
      )}
      <ul className="sr-only">
        {all.map((g) => (
          <li key={g.name}>{`${g.name}: ${g.count} connection${g.count === 1 ? "" : "s"}${g.blocked ? `, ${g.blocked} blocked` : ""}`}</li>
        ))}
      </ul>
    </figure>
  );
}

// Which events each filter shows. Counts come from the same events, so a chip's
// number always matches what clicking it lists.
type Filter = "all" | "connections" | "requests" | "blocked" | "refused";
const FILTERS: [Filter, string, (e: NetEvent) => boolean][] = [
  ["all", "All", () => true],
  ["connections", "Connections", (e) => (e.kind === "connection" || e.kind === "lookup") && e.status === "allowed"],
  ["requests", "Cloud requests", (e) => e.kind === "request"],
  ["blocked", "Blocked", (e) => e.status === "blocked"],
  ["refused", "Incoming refused", (e) => e.kind === "incoming" && e.status === "refused"],
];
const isFilter = (v: string): v is Filter => FILTERS.some(([f]) => f === v);

function matches(e: NetEvent, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const host = e.host ?? e.address ?? "";
  return [host, parentOf(host), e.address, e.purpose, e.detail?.path].some((x) => (x ?? "").toLowerCase().includes(q));
}

type HostStats = { count: number; blocked: number; first: number; last: number };
type Group = { parent: string; name: string; purposes: Set<string>; hosts: Map<string, HostStats> } & HostStats;

// Outside destinations grouped by parent domain, busiest first, like Little Snitch.
function groupDestinations(events: NetEvent[]): Group[] {
  const groups = new Map<string, Group>();
  for (const e of events) {
    if (e.kind === "setting" || e.kind === "incoming") continue;
    const host = e.host ?? e.address;
    if (!host || isLocalHost(host)) continue;
    const parent = parentOf(host);
    const g = groups.get(parent) ?? { parent, name: hostName(parent), purposes: new Set<string>(), hosts: new Map(), count: 0, blocked: 0, first: e.at, last: e.at };
    const h = g.hosts.get(host) ?? { count: 0, blocked: 0, first: e.at, last: e.at };
    for (const x of [g, h]) {
      x.count++;
      if (e.status !== "allowed") x.blocked++;
      x.first = Math.min(x.first, e.at);
      x.last = Math.max(x.last, e.at);
    }
    if (e.purpose) g.purposes.add(e.purpose);
    g.hosts.set(host, h);
    groups.set(parent, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.parent.localeCompare(b.parent));
}

function StatusChip({ count, blocked }: { count: number; blocked: number }) {
  const allBlocked = blocked === count;
  return (
    <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${allBlocked ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : blocked ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-accent/15 text-accent"}`}>
      {allBlocked ? "blocked" : blocked ? `${blocked} blocked` : "allowed"}
    </span>
  );
}

// Allow, Block, or no rule of its own, for one destination or address.
function RuleButtons({ target, rules, onError }: { target: string; rules: Record<string, Rule>; onError: (m: string | null) => void }) {
  const own = rules[target] ?? null;
  const choose = async (action: Rule | null) => onError(await setRule(target, action));
  return (
    <span role="group" aria-label={`Rule for ${target}`} className="flex flex-shrink-0 items-center gap-0.5 rounded-lg bg-muted-foreground/10 p-0.5 text-[11px]">
      {([["allow", "Allow"], ["block", "Block"], [null, "No rule"]] as const).map(([action, label]) => (
        <button
          key={label}
          type="button"
          aria-pressed={own === action}
          onClick={(e) => {
            e.stopPropagation();
            void choose(action);
          }}
          className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${own === action ? (action === "block" ? "bg-amber-500/20 text-amber-700 dark:text-amber-400" : "bg-accent text-on-accent") : "text-muted-foreground hover:text-foreground"}`}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

function DestinationRow({ g, now, rules, onError }: { g: Group; now: number | null; rules: Record<string, Rule>; onError: (m: string | null) => void }) {
  const { prefs } = useChat();
  const [open, setOpen] = useState(false);
  const when = (at: number) => (now === null ? "" : formatWhen(at, prefs, now));
  const several = g.hosts.size > 1 || [...g.hosts.keys()][0] !== g.parent;
  return (
    <li className="rounded-xl border border-muted-foreground/15">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted-foreground/10"
      >
        <span aria-hidden="true" className={`flex-shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`}>
          <Icon name="chevron" size={12} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{showAddress(g.name, prefs.showConnectionAddresses)}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {g.name !== g.parent ? `${showAddress(g.parent, prefs.showConnectionAddresses)}, ` : ""}
            {several ? `${g.hosts.size} address${g.hosts.size === 1 ? "" : "es"}, ` : ""}
            {`${num(g.count)} connection${g.count === 1 ? "" : "s"}`}
            {now !== null ? `, last ${when(g.last)}` : ""}
          </span>
        </span>
        <StatusChip count={g.count} blocked={g.blocked} />
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-muted-foreground/15 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">
              {rules[g.parent] ? `Your rule: ${rules[g.parent]} ${g.parent} and everything under it.` : `A rule for ${g.parent} covers every address under it.`}
            </span>
            <RuleButtons target={g.parent} rules={rules} onError={onError} />
          </div>
          {g.purposes.size > 0 && <p className="text-muted-foreground">Why: {[...g.purposes].join("; ")}.</p>}
          <ul className="flex flex-col gap-1">
            {[...g.hosts.entries()].sort((a, b) => b[1].count - a[1].count).map(([host, h]) => (
              <li key={host} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 break-all font-mono">
                  {showAddress(host, prefs.showConnectionAddresses)}
                  {ruleFor(host, rules) && ruleFor(host, rules) !== host && (
                    <span className="ml-1.5 font-sans text-muted-foreground">(rule for {ruleFor(host, rules)})</span>
                  )}
                </span>
                <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                  {num(h.count)}
                  {now !== null ? `, first ${when(h.first)}, last ${when(h.last)}` : ""}
                </span>
                <StatusChip count={h.count} blocked={h.blocked} />
                {host !== g.parent && <RuleButtons target={host} rules={rules} onError={onError} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

// Your rules: the default for destinations no rule covers, and each rule.
function RulesPanel({ state, error, onError }: { state: NetState; error: string | null; onError: (m: string | null) => void }) {
  const [target, setTarget] = useState("");
  const rules = state.rules ?? {};
  const policy = state.policy ?? "allow";
  const entries = Object.entries(rules).sort(([a], [b]) => a.localeCompare(b));
  const add = async (action: Rule) => {
    const clean = target.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "");
    const problem = await setRule(clean, action);
    onError(problem);
    if (!problem) setTarget("");
  };
  // fastembed falls back from Hugging Face to Google's storage: say so when only one is blocked.
  const hfBlocked = ruleFor("huggingface.co", rules) && rules[ruleFor("huggingface.co", rules)!] === "block";
  const gcsOpen = !ruleFor("storage.googleapis.com", rules) ? policy === "allow" : rules[ruleFor("storage.googleapis.com", rules)!] === "allow";
  return (
    <Panel id="net-rules" title="Rules" icon="shield" count={entries.length} subtitle="Allow or block destinations; a rule covers everything under it">
      {!state.internet && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">Internet access is off, so everything outside is refused, whatever the rules say.</p>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Destinations without a rule</span>
        <Segmented
          label="Destinations without a rule"
          value={policy}
          options={[
            { value: "allow", label: "Allow" },
            { value: "block", label: "Block (allow only what I allow)" },
          ]}
          onChange={(v) => void setPolicy(v)}
        />
        <span className="text-xs text-muted-foreground">
          {policy === "allow"
            ? "Anything you haven't blocked may connect, as before."
            : "Only destinations you allow may connect; cloud models and downloads need an allow rule."}
        </span>
      </div>
      {entries.length > 0 && (
        <ul aria-label="Your rules" className="flex flex-col gap-1.5">
          {entries.map(([t]) => (
            <li key={t} className="flex flex-wrap items-center gap-2 rounded-lg border border-muted-foreground/15 px-3 py-2">
              <span className="min-w-0 flex-1 break-all font-mono text-sm">{t}</span>
              <RuleButtons target={t} rules={rules} onError={onError} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="example.com or an address"
          aria-label="Destination for a new rule"
          className="well w-full max-w-xs rounded-lg px-3 py-2 text-sm"
        />
        <button type="button" disabled={!target.trim()} onClick={() => void add("allow")} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
          Allow
        </button>
        <button type="button" disabled={!target.trim()} onClick={() => void add("block")} className="rounded-lg bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-700 disabled:opacity-50 dark:text-amber-400">
          Block
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {hfBlocked && gcsOpen && (
        <p className="text-xs text-muted-foreground">
          Model downloads that Hugging Face refuses can fall back to Google&apos;s storage (storage.googleapis.com). Block googleapis.com too to stop them.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Rules cover DocuRAG&apos;s own connections. Ollama downloads models itself, so a rule here stops DocuRAG from asking it to.
      </p>
    </Panel>
  );
}

// An eye: show or hide addresses (remembered).
function Eye({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${on ? "Hide" : "Show"} ${label}`}
      title={`${on ? "Hide" : "Show"} ${label}`}
      onClick={() => onChange(!on)}
      className="flex items-center gap-1.5 rounded-lg p-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted-foreground/10 hover:text-foreground"
    >
      <Icon name={on ? "eye" : "eye-off"} size={15} />
    </button>
  );
}

type LocalDetails = { addresses: { interface: string; family: string; address: string; private: boolean }[]; dns: string[] };

// This machine's own details: read locally, hidden until you show them.
function ThisMac({ show, setShow }: { show: boolean; setShow: (v: boolean) => void }) {
  const [details, setDetails] = useState<LocalDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [publicIp, setPublicIp] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/network/local`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: LocalDetails) => !cancelled && setDetails(d))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);
  const hide = (v: string) => (show ? v : "hidden");
  async function checkPublic() {
    setChecking(true);
    setProblem(null);
    try {
      const res = await fetch(`${API_URL}/network/public-ip`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : `It couldn't be checked (${res.status}).`);
      setPublicIp(body.ip);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "It couldn't be checked.");
    } finally {
      setChecking(false);
    }
  }
  return (
    <Panel id="net-this-mac" title="This Mac" icon="monitor" subtitle="Its addresses and DNS, read on this machine; hidden until you show them" actions={<Eye on={show} onChange={setShow} label="this Mac's addresses and DNS" />}>
      {failed ? (
        <p className="text-sm text-muted-foreground">These details aren&apos;t available.</p>
      ) : !details ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">Addresses</dt>
          <dd className="flex flex-col gap-1">
            {details.addresses.length === 0 ? (
              <span className="text-muted-foreground">No network connected</span>
            ) : (
              details.addresses.map((a) => (
                <span key={`${a.interface}-${a.address}`} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{hide(a.address)}</span>
                  <span className="text-xs text-muted-foreground">
                    {a.interface}, {a.family}, {a.private ? "on your local network" : "public"}
                  </span>
                </span>
              ))
            )}
          </dd>
          <dt className="text-muted-foreground">DNS servers</dt>
          <dd className="font-mono">{details.dns.length ? details.dns.map(hide).join(", ") : <span className="font-sans text-muted-foreground">None found</span>}</dd>
          <dt className="text-muted-foreground">Public address</dt>
          <dd className="flex flex-col gap-1">
            {publicIp ? <span className="font-mono">{hide(publicIp)}</span> : null}
            <span className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void checkPublic()} disabled={checking} className="rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent disabled:opacity-50">
                {checking ? "Checking..." : publicIp ? "Check again" : "Check my public address"}
              </button>
              <span className="text-xs text-muted-foreground">Only when you click: it asks api.ipify.org, through your rules, and isn&apos;t kept.</span>
            </span>
            {problem && <span role="alert" className="text-xs text-red-500">{problem}</span>}
          </dd>
        </dl>
      )}
    </Panel>
  );
}

// Shared by the page: a clock for "how long ago", set after mounting (the build pre-renders pages).
function useNetworkClock(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  return now;
}

const FILTER_EVENT = "docurag:network-filter"; // a link on this same page changes the filter (no hashchange then)

// Links to the Network tab, optionally with a filter: /network#requests.
export function openNetwork(filter?: Filter) {
  if (filter) window.dispatchEvent(new CustomEvent(FILTER_EVENT, { detail: filter }));
}

// The Network tab: every connection DocuRAG's server makes outside this machine.
export function NetworkPage() {
  const { state, error } = useNetwork();
  const { prefs, setPref } = useChat();
  const now = useNetworkClock();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.replace("#", "");
      if (isFilter(h)) setFilter(h);
    };
    const fromLink = (e: Event) => {
      const f = (e as CustomEvent<string>).detail;
      if (isFilter(f)) setFilter(f);
    };
    const first = setTimeout(fromHash, 0);
    window.addEventListener("hashchange", fromHash);
    window.addEventListener(FILTER_EVENT, fromLink);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener(FILTER_EVENT, fromLink);
    };
  }, []);

  const [ruleError, setRuleError] = useState<string | null>(null);
  const chosen = FILTERS.find(([f]) => f === filter)!;
  const shown = state ? state.events.filter((e) => chosen[2](e) && matches(e, query.trim())) : [];
  const destinations = groupDestinations(shown);
  const listeningLocal = !!state && state.os.listening.length > 0 && state.os.listening.every(isLocalAddress);
  const unlogged = state ? state.os.outside.filter((o) => !o.logged) : [];

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">Network</h2>
          <p className="text-xs text-muted-foreground">Every connection DocuRAG&apos;s server makes outside this machine, this session</p>
        </div>

        {error || !state ? (
          <p className="text-sm text-muted-foreground">{error ? "The API isn't reachable." : "Loading..."}</p>
        ) : (
          <>
            <div className={`flex flex-col gap-3 rounded-2xl p-4 ${state.internet ? "bg-accent/10" : "well"}`}>
              <InternetSwitch />
              <p className="text-xs text-muted-foreground">{state.guard ? "The guard is active in this process." : "The guard isn't active in this process."}</p>
            </div>

            <div className="flex flex-col gap-3">
              <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
                {FILTERS.map(([f, label, test]) => {
                  const n = state.events.filter(test).length;
                  return (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={filter === f}
                      onClick={() => setFilter(f)}
                      className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors ${filter === f ? "bg-accent text-on-accent" : "well hover:bg-muted-foreground/10"}`}
                    >
                      <span>{label}</span>
                      <span className={`tabular-nums font-semibold ${filter === f ? "" : "text-muted-foreground"}`}>{num(n)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, address, or purpose"
                aria-label="Search connections"
                className="well w-full max-w-md rounded-lg px-3 py-2 text-sm"
              />
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Eye on={prefs.showConnectionAddresses} onChange={(v) => setPref("showConnectionAddresses", v)} label="connection addresses" />
                {prefs.showConnectionAddresses ? "Addresses shown" : "Addresses hidden (also in downloads)"}
              </span>
              </div>
            </div>

            <ThisMac show={prefs.showMyAddresses} setShow={(v) => setPref("showMyAddresses", v)} />

            <RulesPanel state={state} error={ruleError} onError={setRuleError} />

            <Panel id="net-destinations" title="Destinations" icon="globe" count={destinations.length} subtitle="Grouped by parent domain; open one for each address it used" actions={<LogActions state={state} />}>
              {destinations.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {state.events.length === 0 ? "Nothing has left this machine this session." : "No outside destinations match."}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {destinations.map((g) => (
                    <DestinationRow key={g.parent} g={g} now={now} rules={state.rules ?? {}} onError={setRuleError} />
                  ))}
                </ul>
              )}
            </Panel>

            <Panel id="net-map" title="Where connections went" icon="globe">
              <NetworkMap state={state} events={shown} />
            </Panel>

            <Panel id="net-activity" title="Activity" icon="list" count={shown.length} subtitle="Newest first; scrolls on its own">
              {shown.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {state.events.length === 0
                    ? "Nothing has left this machine. With a local model and your models downloaded, this list stays empty."
                    : "Nothing matches the filter."}
                </p>
              ) : (
                <ul aria-label="Activity" className="flex max-h-[28rem] flex-col gap-0.5 overflow-y-auto pr-1">
                  {shown.map((e) => (
                    <EventRow key={e.id} e={e} now={now} />
                  ))}
                </ul>
              )}
            </Panel>

            <Panel id="net-now" title="Right now" icon="info" subtitle="As the operating system reports it">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">Listening on</span>
                {state.os.listening.length ? (
                  state.os.listening.map((a) => (
                    <span key={a} className="well rounded-md px-1.5 py-0.5 font-mono tabular-nums">{a}</span>
                  ))
                ) : (
                  <span className="text-muted-foreground">{state.os.error ? "unavailable" : "nothing in this process"}</span>
                )}
                {state.os.listening.length > 0 && (
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${listeningLocal ? "bg-accent/15 text-accent" : "bg-amber-500/15 text-amber-600 dark:text-amber-400"}`}>
                    {listeningLocal ? "this machine only" : "reachable from your network"}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {state.os.outside.length === 0
                  ? "No open connections outside this machine."
                  : `${state.os.outside.length} open connection${state.os.outside.length === 1 ? "" : "s"} outside: ${state.os.outside.map((o) => o.what ?? o.host ?? showAddress(o.address, prefs.showConnectionAddresses)).join(", ")}.`}
                {unlogged.length > 0 && <span className="font-semibold text-amber-600 dark:text-amber-400"> {unlogged.length} not in the guard&rsquo;s log.</span>}
              </p>
            </Panel>
          </>
        )}
      </div>
    </main>
  );
}

// Insights: the counts at a glance, and the way to the Network tab.
export function NetworkSummary() {
  const { state, error } = useNetwork();
  const top = state ? groupDestinations(state.events).slice(0, 3) : [];
  return (
    <Panel id="ins-network" title="Network" icon={state && !state.internet ? "globe-off" : "globe"} subtitle="Connections outside this machine, this session">
      {error || !state ? (
        <p className="text-sm text-muted-foreground">{error ? "The API isn't reachable." : "Loading..."}</p>
      ) : (
        <>
          <p className="text-sm">
            Internet access <span className="font-semibold">{state.internet ? "on" : "off"}</span>
            {top.length > 0 && <span className="text-muted-foreground">{`. Most contacted: ${top.map((g) => `${g.name} (${num(g.count)})`).join(", ")}.`}</span>}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {FILTERS.slice(1).map(([f, label, test]) => (
              <Link key={f} href={`/network#${f}`} onClick={() => openNetwork(f)} className="well rounded-xl px-3 py-2.5 transition-colors hover:bg-muted-foreground/10">
                <span className="block text-xs text-muted-foreground">{label}</span>
                <span className="block text-lg font-semibold tabular-nums">{num(state.events.filter(test).length)}</span>
              </Link>
            ))}
          </div>
          <Link href="/network" className="self-start text-xs font-semibold text-accent">
            Open the Network tab
          </Link>
        </>
      )}
    </Panel>
  );
}
