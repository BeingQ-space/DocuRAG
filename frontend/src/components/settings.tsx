"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { scrollWithin } from "./scroll";
import { useTheme } from "next-themes";
import pkg from "../../package.json";
import { API_URL, useChat } from "./chat-context";
import { formatBytes, usageStats } from "./insights";
import { announceSection, flash, Panel, Popover, reducedMotion, Segmented, SwitchRow, useDisarm } from "./ui-controls";
import { Icon } from "./icons";
import { formatWhen, useTimeZones } from "./dates";
import { canSpeak, speak, stopSpeaking, useSpeech, useVoices } from "./speech";
import { num, regionName, REGIONS } from "./locale";
import { searchLabel } from "./insights";
import { InternetSwitch } from "./network";
import { AccessSettings } from "./access-notice";
import { useApiUrl } from "./access";
import { InstructionsSetting } from "./instructions-setting";
import { ModelsAndKeys } from "./models-keys";


const STORAGE_LIMIT = 5 * 1024 * 1024; // what browsers typically allow per site

const button =
  "rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2 text-sm font-semibold text-accent transition active:scale-95 disabled:opacity-50";

// Index facts from GET /stats, for the Documents & index section.
type IndexInfo = {
  pdfs_in_folder: number;
  chunks: number;
  embedding_model: string;
  embedding_backend: string;
  chunk_size: number;
  chunk_overlap: number;
  chunk_strategy?: string;
  chunk_headers?: boolean;
  retrieval?: string;
  reranker?: string;
  ocr_available?: boolean;
  ocr_mode?: string;
};

const SHORTCUTS: [string[], string][] = [
  [["Enter"], "Send your message"],
  [["Shift", "Enter"], "New line in the message box"],
  [["Esc"], "Stop the answer being written"],
  [["Enter"], "Save an edited question and ask it again"],
  [["Esc"], "Cancel editing a question"],
  [["Esc"], "Close chat search or the model menu"],
];

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

const noop = () => () => {};

type CacheItem = { key: string; label: string; detail: string; bytes: number | null; count: number; note: string };

const SECTIONS: [string, string, string][] = [
  ["appearance", "Appearance", "palette"],
  ["answers", "Answers", "answers"],
  ["models", "Models & keys", "chip"],
  ["datetime", "Date & time", "clock"],
  ["privacy", "Privacy", "shield"],
  ["documents", "Documents & index", "folder"],
  ["storage", "Storage & cache", "drive"],
  ["shortcuts", "Keyboard shortcuts", "keyboard"],
  ["chats", "Your chats", "chats"],
  ["about", "About", "info"],
];

// Fixed example for the date-format preview (not a real event).
const EXAMPLE_AT = "2026-03-14T15:09:00Z";
const EXAMPLE_NOW = Date.parse("2026-03-17T15:09:00Z");

// Top-right menu: jump to any section, opening it first if it's collapsed.
type Order = "suggested" | "az" | "za" | "recent";
const ORDERS: [Order, string, string][] = [
  ["suggested", "Suggested", "Most used first"],
  ["az", "A to Z", "By name"],
  ["za", "Z to A", "By name, reversed"],
  ["recent", "Recently used", "Where you last changed something"],
];

// Section ids in the chosen order. "Recently used" puts sections you changed
// something in first (from this browser's list of names; no times are kept).
function orderSections(mode: Order, recent: string[]): string[] {
  const ids = SECTIONS.map(([id]) => id);
  const label = Object.fromEntries(SECTIONS.map(([id, name]) => [id, name]));
  if (mode === "az") return [...ids].sort((a, b) => label[a].localeCompare(label[b]));
  if (mode === "za") return [...ids].sort((a, b) => label[b].localeCompare(label[a]));
  if (mode === "recent") return [...recent.filter((id) => ids.includes(id)), ...ids.filter((id) => !recent.includes(id))];
  return ids;
}

// Top-right: how the sections are ordered.
function OrderMenu() {
  const { prefs, setPref } = useChat();
  return (
    <Popover icon="sort" label="Order of sections" active={prefs.settingsOrder !== "suggested"}>
      {(close) => (
        <div role="menu" aria-label="Order of sections" className="flex w-60 flex-col gap-0.5">
          {ORDERS.map(([mode, name, hint]) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={prefs.settingsOrder === mode}
              onClick={() => {
                setPref("settingsOrder", mode);
                close();
              }}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent/15"
            >
              <span className="flex-1">
                <span className={`block ${prefs.settingsOrder === mode ? "font-semibold text-accent" : ""}`}>{name}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
              {prefs.settingsOrder === mode && (
                <span className="text-accent">
                  <Icon name="check" size={14} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function JumpMenu({ order }: { order: string[] }) {
  const { prefs, setPref } = useChat();
  const [open, setOpen] = useState(false);

  function jump(id: string) {
    setOpen(false);
    if (prefs.collapsedSections.includes(id)) {
      setPref("collapsedSections", prefs.collapsedSections.filter((x) => x !== id));
    }
    requestAnimationFrame(() => {
      const el = document.getElementById(`section-${id}`);
      scrollWithin(el, "start", !reducedMotion());
      flash(el);
    });
  }

  return (
    <div className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Jump to a section"
        className="glass flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition active:scale-95"
      >
        <Icon name="list" />
        Sections
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close menu" tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div role="menu" aria-label="Settings sections" className="glass-menu absolute right-0 z-20 mt-2 w-60 rounded-xl p-1">
            {order.map((sid) => SECTIONS.find(([id]) => id === sid)!).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                onClick={() => jump(id)}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-semibold transition-colors hover:bg-accent/10"
              >
                <span className="text-accent">
                  <Icon name={icon} />
                </span>
                {label}
                {prefs.collapsedSections.includes(id) && <span className="ml-auto text-xs font-normal text-muted-foreground">collapsed</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Settings > Answers > Read aloud: an on-device voice and a speed, with a sample.
function ReadAloudSettings() {
  const { prefs, setPref } = useChat();
  const voices = useVoices();
  const speech = useSpeech();
  if (!canSpeak()) return null;
  const sample = "This is how DocuRAG reads an answer aloud, with the voice and speed you choose.";
  const trying = speech.id === "settings-sample";
  const rates: [number, string][] = [[0.85, "Slower"], [1, "Normal"], [1.25, "Faster"], [1.5, "Fastest"]];
  return (
    <Row label="Read aloud" hint="The speaker button under each answer. Only voices that run on this computer are listed, so nothing is sent anywhere to be spoken.">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Read-aloud voice"
            value={prefs.speechVoice ?? ""}
            onChange={(e) => setPref("speechVoice", e.target.value || null)}
            className="well min-w-0 max-w-xs flex-1 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">System default</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => (trying ? stopSpeaking() : speak("settings-sample", sample, { voice: prefs.speechVoice, rate: prefs.speechRate }))}
            className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent"
          >
            {trying ? "Stop" : "Try it"}
          </button>
        </div>
        <Segmented
          label="Read-aloud speed"
          value={String(prefs.speechRate)}
          options={rates.map(([v, label]) => ({ value: String(v), label }))}
          onChange={(v) => setPref("speechRate", Number(v))}
        />
      </div>
    </Row>
  );
}

export function Settings() {
  const apiUrl = useApiUrl();
  const { conversations, activeId, importChats, clearChats, prefs, setPref, view, setView, renderMarkdown, setRenderMarkdown, touchSection } =
    useChat();
  // The order is taken when the page opens or a new order is picked, then kept
  // while you work, so a section doesn't jump away as you change something in it.
  const [frozen, setFrozen] = useState<{ mode: Order; order: string[] } | null>(null);
  if (frozen === null || frozen.mode !== prefs.settingsOrder) {
    setFrozen({ mode: prefs.settingsOrder, order: orderSections(prefs.settingsOrder, prefs.recentSections) });
  }
  const order = frozen?.mode === prefs.settingsOrder ? frozen.order : orderSections(prefs.settingsOrder, prefs.recentSections);
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(noop, () => true, () => false); // theme is only known in the browser
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<IndexInfo | null>(null);
  const [api, setApi] = useState<"checking" | "ok" | "down">("checking");
  const [indexBusy, setIndexBusy] = useState<string | null>(null);
  const [indexNote, setIndexNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [cacheItems, setCacheItems] = useState<CacheItem[] | null>(null);
  const [cachePick, setCachePick] = useState<string[]>([]);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [cacheNote, setCacheNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmCache, setConfirmCache] = useState(false);
  useDisarm(confirmClear, () => setConfirmClear(false));
  useDisarm(confirmRebuild, () => setConfirmRebuild(false));
  useDisarm(confirmCache, () => setConfirmCache(false));
  const zones = useTimeZones();

  async function loadCache() {
    try {
      const res = await fetch(`${API_URL}/cache`);
      if (!res.ok) throw new Error(String(res.status));
      setCacheItems((await res.json()).items);
    } catch {
      setCacheItems(null);
    }
  }

  async function clearCache() {
    if (!confirmCache) {
      setConfirmCache(true);
      setTimeout(() => setConfirmCache(false), 3000);
      return;
    }
    setConfirmCache(false);
    setCacheBusy(true);
    setCacheNote(null);
    try {
      const res = await fetch(`${API_URL}/cache/clear`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: cachePick }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Request failed (${res.status}).`);
      const freed = Object.values(data.freed as Record<string, number | null>).reduce<number>((a, b) => a + (b ?? 0), 0);
      setCacheItems(data.items);
      setCachePick([]);
      setCacheNote({ text: freed ? `Cleared, freeing ${formatBytes(freed)}.` : "Cleared." });
    } catch (e) {
      setCacheNote({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setCacheBusy(false);
    }
  }

  async function loadIndex() {
    try {
      const res = await fetch(`${API_URL}/stats`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setIndex(data.index && !("error" in data.index) ? data.index : null);
      setApi("ok");
    } catch {
      setApi("down");
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/stats`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        if (cancelled) return;
        setIndex(data.index && !("error" in data.index) ? data.index : null);
        setApi("ok");
      })
      .catch(() => !cancelled && setApi("down"));
    fetch(`${API_URL}/cache`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => !cancelled && setCacheItems(data.items))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function indexAction(kind: "ingest" | "rebuild") {
    if (kind === "rebuild" && !confirmRebuild) {
      setConfirmRebuild(true);
      setTimeout(() => setConfirmRebuild(false), 3000);
      return;
    }
    setConfirmRebuild(false);
    setIndexBusy(kind === "rebuild" ? "Rebuilding the index from your files... large or scanned files take a while" : "Indexing new and changed files...");
    setIndexNote(null);
    try {
      const res = await fetch(`${API_URL}/${kind === "rebuild" ? "index/rebuild" : "ingest"}`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Request failed (${res.status}).`);
      const added = data.chunks_added ?? 0;
      setIndexNote({ text: kind === "rebuild" ? `Rebuilt: ${num(added)} chunks.` : added ? `Added ${num(added)} chunks.` : "Everything was already indexed." });
      await loadIndex();
    } catch (e) {
      setIndexNote({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setIndexBusy(null);
    }
  }

  const usage = usageStats(conversations);
  const backup = JSON.stringify({ v: 1, conversations, activeId });
  const used = Math.min(100, (backup.length / STORAGE_LIMIT) * 100);

  function exportChats() {
    const url = URL.createObjectURL(new Blob([backup], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "docurag-chats-backup.json"; // no date in the name, by design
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

  const chunking = index
    ? `${index.chunk_strategy === "sentences" ? "By sentence" : "By line"}, ${index.chunk_size} characters, ${index.chunk_overlap} overlap${index.chunk_headers ? ", with headers" : ""}`
    : "...";
  const ocr = !index
    ? "..."
    : index.ocr_mode === "off"
      ? "Off (scanned pages and images are skipped)"
      : index.ocr_available
        ? "On: scanned pages and images are read with offline OCR"
        : "Not installed (run uv sync)";

  // Every section, rendered in the order chosen above the page.
  const panels: Record<string, ReactNode> = {
    appearance: (
          <Panel id="appearance" title="Appearance" icon="palette" subtitle="Theme, view, text size, and motion">
            <Row label="Theme">
              {mounted ? (
                <Segmented
                  label="Theme"
                  value={(theme ?? "dark") as "light" | "dark" | "system"}
                  options={[
                    { value: "light", label: "Light" },
                    { value: "dark", label: "Dark" },
                    { value: "system", label: "Match system" },
                  ]}
                  onChange={setTheme}
                />
              ) : (
                <span className="h-9" />
              )}
            </Row>
            <Row label="View" hint="Terminal shows the same conversation as a command-line log.">
              <Segmented
                label="View"
                value={view}
                options={[
                  { value: "chat", label: "Chat" },
                  { value: "terminal", label: "Terminal" },
                ]}
                onChange={setView}
              />
            </Row>
            <Row label="Answer formatting">
              <Segmented
                label="Answer formatting"
                value={renderMarkdown ? "markdown" : "plain"}
                options={[
                  { value: "markdown", label: "Markdown" },
                  { value: "plain", label: "Plain text" },
                ]}
                onChange={(v) => setRenderMarkdown(v === "markdown")}
              />
            </Row>
            <Row label="Text size">
              <Segmented
                label="Text size"
                value={prefs.textSize}
                options={[
                  { value: "small", label: "Small" },
                  { value: "default", label: "Default" },
                  { value: "large", label: "Large" },
                ]}
                onChange={(v) => setPref("textSize", v)}
              />
            </Row>
            <Row label="Motion" hint="Reduce turns off animations, even when your system allows them.">
              <Segmented
                label="Motion"
                value={prefs.motion}
                options={[
                  { value: "system", label: "Match system" },
                  { value: "reduce", label: "Reduce" },
                ]}
                onChange={(v) => setPref("motion", v)}
              />
            </Row>
            <SwitchRow
              label="Answer details"
              checked={prefs.showDetails}
              onChange={(v) => setPref("showDetails", v)}
              hint="Tokens and timing under each answer. The model name always shows."
            />
          </Panel>
    ),
    answers: (
          <Panel id="answers" title="Answers" icon="answers" subtitle="New chats, memory, your instructions, and notes under answers">
            <Row label="New chats start in" hint="Sourced answers come only from your files, with citations; Freeform uses the model's own knowledge.">
              <Segmented
                label="New chats start in"
                value={prefs.newChatFreeform ? "freeform" : "sourced"}
                options={[
                  { value: "sourced", label: "Sourced" },
                  { value: "freeform", label: "Freeform" },
                ]}
                onChange={(v) => setPref("newChatFreeform", v === "freeform")}
              />
            </Row>
            <Row label={`Memory length: the last ${prefs.memoryTurns} turn${prefs.memoryTurns === 1 ? "" : "s"}`} hint="How many earlier question-and-answer pairs are sent with a follow-up, when memory is on. More context, more tokens.">
              <input
                type="range"
                min={1}
                max={10}
                value={prefs.memoryTurns}
                onChange={(e) => setPref("memoryTurns", Number(e.target.value))}
                aria-label="Memory length"
                className="w-full max-w-sm accent-accent"
              />
            </Row>
            <Row
              label="Copying an answer"
              hint={
                <>
                  What the copy button under an answer puts on the clipboard. Details: the model, tokens, time taken, mode, and the documents asked within. To add when each message was sent, to questions and answers alike, turn on Times in copies and exports in{" "}
                  <button type="button" onClick={() => announceSection("datetime")} className="font-semibold text-accent">
                    Date &amp; time
                  </button>
                  .
                </>
              }
            >
              <Segmented
                label="Copying an answer"
                value={prefs.copyAnswer}
                options={[
                  { value: "answer", label: "Answer only" },
                  { value: "sources", label: "With sources" },
                  { value: "details", label: "With sources and details" },
                ]}
                onChange={(v) => setPref("copyAnswer", v)}
              />
            </Row>
            <SwitchRow
              label="Show the answer as it's written"
              checked={prefs.streamText}
              onChange={(v) => setPref("streamText", v)}
              hint="Words appear as the model writes them, and Stop ends the work on the server. Turn off to wait and see the finished answer at once."
            />
            <ReadAloudSettings />
            <SwitchRow
              label="Citation-check notes"
              checked={prefs.showCitationNotes}
              onChange={(v) => setPref("showCitationNotes", v)}
              hint="Warns when a cited passage shares few words with the sentence citing it. Copied chats always include the notes."
            />
            <SwitchRow
              label="Uncited-statement notes"
              checked={prefs.showUncitedNotes}
              onChange={(v) => setPref("showUncitedNotes", v)}
              hint="Lists factual statements in an answer that carry no citation."
            />
            <InstructionsSetting />
          </Panel>
    ),
    datetime: (
          <Panel id="datetime" title="Date & time" icon="clock" subtitle="How dates, times, and numbers are written everywhere in DocuRAG">
            <SwitchRow
              label="Show the time of day"
              checked={prefs.showClock}
              onChange={(v) => setPref("showClock", v)}
              hint="Off: only how long ago, or the date. On: the exact time too, wherever a date appears."
            />
            <Row label="Format" hint={`Example: ${formatWhen(EXAMPLE_AT, prefs, EXAMPLE_NOW)}`}>
              <Segmented
                label="Date format"
                value={prefs.dateFormat}
                options={[
                  { value: "relative", label: "How long ago" },
                  { value: "date", label: "Date" },
                  { value: "iso", label: "ISO 8601" },
                ]}
                onChange={(v) => setPref("dateFormat", v)}
              />
            </Row>
            <Row label="Time zone">
              <select
                value={prefs.timeZone}
                onChange={(e) => setPref("timeZone", e.target.value)}
                aria-label="Time zone"
                className="well w-full max-w-sm rounded-lg px-3 py-2 text-sm"
              >
                <option value="local">This computer&apos;s time zone</option>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Region" hint="Date order, month style, and number separators. DocuRAG's words stay in English.">
              <select
                value={prefs.region}
                onChange={(e) => setPref("region", e.target.value)}
                aria-label="Region"
                className="well w-full max-w-sm rounded-lg px-3 py-2 text-sm"
              >
                <option value="system">This computer&apos;s region</option>
                {REGIONS.map((code) => (
                  <option key={code} value={code}>
                    {regionName(code)}
                  </option>
                ))}
              </select>
            </Row>
            {prefs.showClock && (
              <Row label="Clock">
                <Segmented
                  label="Clock"
                  value={prefs.clock}
                  options={[
                    { value: "region", label: "Region's" },
                    { value: "12", label: "12-hour" },
                    { value: "24", label: "24-hour" },
                  ]}
                  onChange={(v) => setPref("clock", v)}
                />
              </Row>
            )}
            <SwitchRow
              label="Times in copies and exports"
              checked={prefs.timesInCopies}
              onChange={(v) => setPref("timesInCopies", v)}
              hint="Adds when each message was sent to copied answers, copied Traces, chat downloads, PDFs, and the network log. Off by default, so what you paste or send shows no dates."
            />
            <p className="text-xs text-muted-foreground">Example number: {num(12345.6, 1)}</p>
          </Panel>
    ),
    models: (
          <Panel id="models" title="Models & keys" icon="chip" subtitle="Defaults for new chats, local models, and cloud API keys">
            <ModelsAndKeys />
          </Panel>
    ),
    privacy: (
          <Panel id="privacy" title="Privacy" icon="shield" subtitle="Internet access, file dates, activity, system details, and names in charts">
            <InternetSwitch />
            <AccessSettings />
            <SwitchRow
              label="File dates"
              checked={prefs.showFileDates}
              onChange={(v) => setPref("showFileDates", v)}
              hint="When each file was added, last indexed, and last modified, on the Documents page, written as Date & time says."
            />
            <SwitchRow
              label="Activity over time"
              checked={prefs.showActivity}
              onChange={(v) => setPref("showActivity", v)}
              hint="A questions-per-day chart on Insights. It reveals when you use DocuRAG."
            />
            <SwitchRow
              label="System details"
              checked={prefs.showSystemDetails}
              onChange={(v) => setPref("showSystemDetails", v)}
              hint="Platform, Python version, and hardware details on Insights."
            />
            <SwitchRow
              label="Message times"
              checked={prefs.showMessageTimes}
              onChange={(v) => setPref("showMessageTimes", v)}
              hint="How long ago each message was sent, shown on hover."
            />
            <SwitchRow
              label="Document names in charts"
              checked={prefs.showDocNames}
              onChange={(v) => setPref("showDocNames", v)}
              hint="Off shows Document 1, 2, and so on in Insights charts, handy for screenshots."
            />
          </Panel>
    ),
    documents: (
          <Panel id="documents" title="Documents & index" icon="folder" subtitle="Index status, chunking, OCR, and rebuilding">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Files</dt>
              <dd className="font-semibold">{index ? `${index.pdfs_in_folder} in your library, ${num(index.chunks)} chunks searchable` : "..."}</dd>
              <dt className="text-muted-foreground">Chunking</dt>
              <dd className="font-semibold">{chunking}</dd>
              <dt className="text-muted-foreground">Embeddings</dt>
              <dd className="break-words font-semibold">{index ? `${index.embedding_model} (${index.embedding_backend})` : "..."}</dd>
              <dt className="text-muted-foreground">Search</dt>
              <dd className="break-words font-semibold">{index ? searchLabel(index.retrieval, index.reranker) : "..."}</dd>
              <dt className="text-muted-foreground">OCR</dt>
              <dd className="font-semibold">{ocr}</dd>
            </dl>
            <SwitchRow
              label="Remove metadata when adding files"
              checked={prefs.stripMetadata}
              onChange={(v) => setPref("stripMetadata", v)}
              hint="Before a file is stored and indexed: the author, software, and dates of PDFs and Word files, and the camera, date taken, and GPS location of photos. The contents stay as they are; password-protected PDFs are left alone. Each upload says what was removed."
            />
            <p className="text-xs text-muted-foreground">
              Chunking, embeddings, search, and OCR are set in the .env file; changing chunking or the embedding model rebuilds the index automatically. Rebuild after changing OCR.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!!indexBusy || api !== "ok"} onClick={() => void indexAction("ingest")} className={button}>
                Index new files
              </button>
              <button
                type="button"
                disabled={!!indexBusy || api !== "ok"}
                data-armed={confirmRebuild || undefined}
                onClick={() => void indexAction("rebuild")}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition active:scale-95 disabled:opacity-50 ${
                  confirmRebuild ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {confirmRebuild ? "Click again to re-read every file" : "Rebuild index"}
              </button>
            </div>
            {(indexBusy || indexNote) && (
              <p role="status" className={`text-sm ${indexNote?.error ? "text-red-500" : "text-muted-foreground"} ${indexBusy ? "animate-pulse motion-reduce:animate-none" : ""}`}>
                {indexBusy ?? indexNote?.text}
              </p>
            )}
            <p className="text-xs text-muted-foreground">Password-protected PDFs need unlocking again after a rebuild.</p>
          </Panel>
    ),
    storage: (
          <Panel id="storage" title="Storage & cache" icon="drive" subtitle="Cached models and reports, and clearing them">
            <p className="text-xs text-muted-foreground">Your files, index, and chats are never included.</p>
            {cacheItems === null ? (
              <p className="text-sm text-muted-foreground">{api === "down" ? "The API isn't reachable." : "Checking..."}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {cacheItems.map((it) => {
                  const empty = it.count === 0;
                  return (
                    <li key={it.key} className="flex items-start gap-3 rounded-xl border border-muted-foreground/15 p-3">
                      <input
                        id={`cache-${it.key}`}
                        type="checkbox"
                        disabled={empty || cacheBusy}
                        checked={cachePick.includes(it.key)}
                        onChange={(e) =>
                          setCachePick((p) => (e.target.checked ? [...p, it.key] : p.filter((k) => k !== it.key)))
                        }
                        className="mt-1 h-4 w-4 accent-accent"
                      />
                      <label htmlFor={`cache-${it.key}`} className="min-w-0 flex-1 text-sm">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="font-semibold">{it.label}</span>
                          <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                            {empty ? "empty" : it.bytes !== null ? formatBytes(it.bytes) : `${it.count} loaded`}
                          </span>
                        </span>
                        {!empty && (
                          <span className="block truncate text-xs text-muted-foreground" title={it.detail}>
                            {it.detail}
                          </span>
                        )}
                        <span className="block text-xs text-muted-foreground">{it.note}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              {cacheItems !== null && cacheItems.some((it) => it.count > 0) && (
                <button
                  type="button"
                  disabled={cacheBusy}
                  onClick={() => {
                    const all = cacheItems.filter((it) => it.count > 0).map((it) => it.key);
                    setCachePick(all.every((k) => cachePick.includes(k)) ? [] : all);
                  }}
                  className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  {cacheItems.filter((it) => it.count > 0).every((it) => cachePick.includes(it.key)) ? "Select none" : "Select all"}
                </button>
              )}
              <button
                type="button"
                disabled={cacheBusy || cachePick.length === 0}
                data-armed={confirmCache || undefined}
                onClick={() => void clearCache()}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition active:scale-95 disabled:opacity-50 ${
                  confirmCache ? "bg-red-500/15 text-red-500" : "border border-accent/30 bg-accent/10 text-accent"
                }`}
              >
                {confirmCache ? `Click again to clear ${cachePick.length}` : "Clear selected"}
              </button>
              <button type="button" disabled={cacheBusy} onClick={() => void loadCache()} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50">
                Refresh
              </button>
            </div>
            {cacheNote && (
              <p role="status" className={`text-sm ${cacheNote.error ? "text-red-500" : "text-muted-foreground"}`}>
                {cacheNote.text}
              </p>
            )}
          </Panel>
    ),
    shortcuts: (
          <Panel id="shortcuts" title="Keyboard shortcuts" icon="keyboard" subtitle="Keys for sending, stopping, and editing">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              {SHORTCUTS.map(([keys, what]) => (
                <div key={what} className="contents">
                  <dt className="flex items-center gap-1">
                    {keys.map((k, i) => (
                      <span key={k} className="flex items-center gap-1">
                        {i > 0 && <span className="text-xs text-muted-foreground">+</span>}
                        <kbd className="rounded-md border border-muted-foreground/30 bg-muted-foreground/10 px-1.5 py-0.5 font-sans text-xs font-semibold">
                          {k}
                        </kbd>
                      </span>
                    ))}
                  </dt>
                  <dd className="text-muted-foreground">{what}</dd>
                </div>
              ))}
            </dl>
          </Panel>
    ),
    chats: (
          <Panel id="chats" title="Your chats" icon="chats" subtitle="Back up, restore, or delete the chats in this browser">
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
                data-armed={confirmClear || undefined}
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
          </Panel>
    ),
    about: (
          <Panel id="about" title="About" icon="info" subtitle="Version, API connection, and links">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Version</dt>
              <dd className="font-semibold">DocuRAG {pkg.version}</dd>
              <dt className="text-muted-foreground">API</dt>
              <dd className="flex items-center gap-2 font-semibold">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${api === "ok" ? "bg-accent" : api === "down" ? "bg-red-500" : "bg-muted-foreground"}`}
                />
                {apiUrl} {api === "ok" ? "(connected)" : api === "down" ? "(not reachable)" : ""}
              </dd>
            </dl>
            <div className="flex flex-wrap gap-2">
              <a href={`${apiUrl}/docs`} target="_blank" rel="noreferrer" className={button}>
                API documentation
              </a>
              <a href="https://github.com/BeingQ-space/DocuRAG" target="_blank" rel="noreferrer" className={button}>
                Source code
              </a>
            </div>
          </Panel>
    ),
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">Settings</h2>
          <div className="flex items-center gap-2">
            <OrderMenu />
            <JumpMenu order={order} />
          </div>
        </div>

        {order.map((id) => (
          <div
            key={id}
            // Noted just after the event: updating during it would re-render mid-click
            // and undo a controlled checkbox before its change arrives.
            onClickCapture={(e) => {
              const t = e.target as Element;
              if (!t.closest("header") && t.closest("button, input, select, textarea, a, [role=switch]")) setTimeout(() => touchSection(id), 0);
            }}
            onChangeCapture={() => setTimeout(() => touchSection(id), 0)}
          >
            {panels[id]}
          </div>
        ))}
      </div>
    </main>
  );
}
