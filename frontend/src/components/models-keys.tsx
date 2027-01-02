"use client";

// Settings > Models & keys, in three blocks: defaults for new chats, the local
// models installed in Ollama (wake, sleep, remove, add from a file), and cloud
// API keys kept in the macOS Keychain (add, show, copy, check, replace, remove).
import { num } from "./locale";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL, PROVIDER_LABEL, useChat } from "./chat-context";
import { accessKey, KEY_HEADER } from "./access";
import { Icon } from "./icons";
import { useNetwork } from "./network";
import { announceSection, Segmented, SwitchRow, useDisarm } from "./ui-controls";
import Link from "next/link";

type KeyRow = { provider: string; name: string; variable: string; source: "store" | "env" | "environment" | null; ends: string | null; overrides_env: boolean };
type KeyStatus = { store: string | null; providers: KeyRow[] };
type LocalModel = { model: string; disk: number; parameters: string | null; quantization: string | null; family: string | null; loaded: boolean; memory: number | null };
type Job = { id: string; model: string; state: "running" | "done" | "error" | "cancelled"; step?: "upload" | "download" | "copy" | "create" | "done"; size?: number; message: string | null;
  kind?: "pull" | "link"; status?: string; completed?: number; total?: number; source?: string };
type LinkFile = { file: string; size: number; quant: string | null; fit: Suggestion["fit"] | null; split: boolean; usable: boolean; pull: string | null; url: string };
type LinkInfo =
  | { kind: "pull"; name: string }
  | { kind: "choices"; repo: string; files: LinkFile[]; recommended: string | null }
  | { kind: "file"; url: string; filename: string; host: string; size: number; fit: Suggestion["fit"] | null };
type Suggestion = { model: string; name: string; size: number; note: string; installed: boolean; fit: "comfortable" | "tight" | "too big" };
const FIT: Record<Suggestion["fit"], [string, string, string]> = {
  comfortable: ["Fits comfortably", "bg-accent/15 text-accent", "Uses at most half of this Mac's memory."],
  tight: ["Tight fit", "bg-amber-500/15 text-amber-700 dark:text-amber-400", "It runs, best with other apps (like many browser tabs) closed."],
  "too big": ["Too big", "bg-red-500/10 text-red-700 dark:text-red-400", "Needs more memory than this Mac has; it would be very slow."],
};

// Sizes: GB for models, MB below 1 GB (so a small file never reads "0.0 GB").
const gb = (n: number | null | undefined) => (!n ? "" : n >= 1e9 ? `${num(n / 1e9, 1)} GB` : `${num(Math.max(1, Math.round(n / 1e6)))} MB`);
const REVEAL_SECONDS = 30;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail ?? `Request failed (${res.status})`);
  return data as T;
}
const post = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// A small icon button with a tooltip and an accessible name.
function IconButton({ icon, label, onClick, disabled, tone = "muted", pressed }: { icon: string; label: string; onClick: () => void; disabled?: boolean; tone?: "muted" | "accent" | "warn"; pressed?: boolean }) {
  const color = tone === "accent" ? "text-accent" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground hover:text-foreground";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-muted-foreground/10 disabled:opacity-40 ${color}`}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

function Block({ title, description, aside, children }: { title: string; description: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

async function pasteInto(set: (v: string) => void, onError: (m: string) => void) {
  try {
    set((await navigator.clipboard.readText()).trim());
  } catch {
    onError("The browser didn't allow pasting here; use Cmd+V in the field.");
  }
}

// ---------- Local models ----------
function LocalModels() {
  const { prefs, setPref, reloadModels } = useChat();
  const [list, setList] = useState<{ reachable: boolean; models: LocalModel[]; reason?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  useDisarm(confirm !== null, () => setConfirm(null));
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<"download" | "file">("download");
  const [catalog, setCatalog] = useState<{ memory: number; suggestions: Suggestion[] } | null>(null);
  const [anyModel, setAnyModel] = useState("");
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);
  const [looking, setLooking] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [room, setRoom] = useState<{ needs: number; free: number } | null>(null);
  const [over, setOver] = useState(false);
  const [sent, setSent] = useState<number | null>(null); // upload progress, 0 to 1
  const picker = useRef<HTMLInputElement>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  const { state: net } = useNetwork();
  const online = net?.internet !== false;

  async function refresh() {
    try {
      setList(await api("/models/local"));
      setCatalog(await api("/models/catalog"));
    } catch {
      setList({ reachable: false, models: [], reason: "The API isn't reachable." });
    }
  }
  useEffect(() => {
    let cancelled = false;
    api<{ reachable: boolean; models: LocalModel[] }>("/models/local")
      .then((d) => !cancelled && setList(d))
      .catch(() => !cancelled && setList({ reachable: false, models: [], reason: "The API isn't reachable." }));
    api<{ memory: number; suggestions: Suggestion[] }>("/models/catalog")
      .then((d) => !cancelled && setCatalog(d))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // While an import runs: follow it, then refresh the lists.
  useEffect(() => {
    if (!job || job.state !== "running") return;
    const t = setInterval(async () => {
      try {
        const next = await api<Job>(`/models/ollama/${job.kind === "pull" ? "pull" : "import"}/${job.id}`);
        setJob(next);
        if (next.state === "done") {
          void refresh();
          reloadModels();
          setPath(""); // ready for another, with no accidental second import
          setName("");
          setNameTouched(false);
          setAnyModel("");
        }
      } catch {
        /* try again on the next tick */
      }
    }, 1000);
    return () => clearInterval(t);
  }, [job, reloadModels]);

  async function act(model: string, action: "load" | "unload" | "remove") {
    setBusy(`${action}:${model}`);
    setError(null);
    setConfirm(null);
    try {
      await api(`/models/ollama/${action}`, post({ model }));
      await refresh();
      if (action === "remove") {
        reloadModels();
        if (prefs.defaultModel?.provider === "ollama" && prefs.defaultModel.model === model) setPref("defaultModel", null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  async function suggest(p: string) {
    if (!p.trim() || nameTouched) return;
    try {
      const d = await api<{ name: string }>(`/models/suggest-name?${new URLSearchParams({ path: p })}`);
      setName(d.name);
    } catch {
      /* the user can type one */
    }
  }

  async function startPull(model: string) {
    setFormError(null);
    try {
      setJob(await api<Job>("/models/ollama/pull", post({ model })));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't start the download.");
    }
  }
  async function cancelPull() {
    if (job?.kind === "pull" || job?.kind === "link") await api(`/models/ollama/pull/${job.id}/cancel`, { method: "POST" }).catch(() => {});
  }
  // A name goes straight to Ollama; a link is looked up first, to show what it offers.
  async function nameOrLink(value: string) {
    setFormError(null);
    setLinkInfo(null);
    if (!/^https?:\/\//i.test(value)) return void startPull(value);
    setLooking(true);
    try {
      const info = await api<LinkInfo>("/models/link", post({ url: value }));
      if (info.kind === "pull") void startPull(info.name);
      else setLinkInfo(info);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't use that link.");
    } finally {
      setLooking(false);
    }
  }
  async function downloadFile(url: string) {
    setFormError(null);
    try {
      setJob(await api<Job>("/models/link/download", post({ url })));
      setLinkInfo(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't start the download.");
    }
  }
  function getFile(f: LinkFile) {
    if (f.pull) {
      setLinkInfo(null);
      void startPull(f.pull);
    } else void downloadFile(f.url);
  }

  // A file dropped or chosen: checked right away (type, name, space) so problems show before copying.
  async function choose(f: File) {
    setFormError(null);
    setRoom(null);
    setFile(f);
    if (!f.name.toLowerCase().endsWith(".gguf")) {
      setFormError("Ollama can add a model from a .gguf file; this isn't one.");
      return;
    }
    try {
      const q = new URLSearchParams({ filename: f.name, size: String(f.size), ...(nameTouched && name.trim() ? { name: name.trim() } : {}) });
      const d = await api<{ name: string; needs: number; free: number }>(`/models/ollama/upload-check?${q}`);
      if (!nameTouched) setName(d.name);
      setRoom({ needs: d.needs, free: d.free });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "That file can't be added.");
    }
  }

  // The browser can't share a file's path, so the file itself goes to DocuRAG's server
  // on this Mac (with progress; XMLHttpRequest reports upload progress, fetch doesn't).
  function upload() {
    if (!file) return;
    setFormError(null);
    setSent(0);
    const req = new XMLHttpRequest();
    xhr.current = req;
    req.open("POST", `${API_URL}/models/ollama/upload?${new URLSearchParams({ filename: file.name, ...(name.trim() ? { name: name.trim() } : {}) })}`);
    if (accessKey()) req.setRequestHeader(KEY_HEADER, accessKey()); // the API needs DocuRAG's access key
    req.setRequestHeader("Content-Type", "application/octet-stream");
    req.upload.onprogress = (e) => e.lengthComputable && setSent(e.loaded / e.total);
    req.onload = () => {
      xhr.current = null;
      setSent(null);
      let data: Job & { detail?: string } = {} as Job & { detail?: string };
      try {
        data = JSON.parse(req.responseText);
      } catch {
        /* not JSON */
      }
      if (req.status >= 200 && req.status < 300) {
        setJob(data);
        setFile(null);
        setRoom(null);
      } else setFormError(data.detail ?? `The upload failed (${req.status}).`);
    };
    req.onerror = () => {
      xhr.current = null;
      setSent(null);
      setFormError("The upload stopped; is the API running?");
    };
    req.onabort = () => {
      xhr.current = null;
      setSent(null);
      setFormError("Upload cancelled; nothing was added.");
    };
    req.send(file);
  }

  // While adding from a file: a file dropped outside the zone shouldn't open in the browser.
  useEffect(() => {
    if (tab !== "file") return;
    const stop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, [tab]);

  async function startImport() {
    setFormError(null);
    try {
      setJob(await api<Job>("/models/ollama/import", post({ path, name: name.trim() || undefined })));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't start.");
    }
  }

  const isDefault = (m: string) => prefs.defaultModel?.provider === "ollama" && prefs.defaultModel.model === m;
  const models = list?.models ?? [];
  return (
    <Block title="Local models" description="Installed in Ollama on this Mac. Answers from these never leave your machine." aside={list?.reachable ? <span className="text-xs tabular-nums text-muted-foreground">{models.length} installed</span> : null}>
      {list && !list.reachable && <p className="well rounded-xl px-3 py-2.5 text-xs text-muted-foreground">{list.reason} Start Ollama to see and manage local models.</p>}
      {models.length > 0 && (
        <ul className="well flex flex-col divide-y divide-muted-foreground/10 rounded-xl">
          {models.map((m) => (
            <li key={m.model} className="flex items-center gap-3 px-3 py-2.5">
              <span aria-hidden="true" className={`h-2 w-2 flex-shrink-0 rounded-full ${m.loaded ? "bg-accent" : "border border-muted-foreground"}`} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate font-mono text-sm font-semibold">
                  {m.model}
                  {isDefault(m.model) && <span className="rounded-full bg-accent/15 px-1.5 font-sans text-[10px] font-semibold text-accent">new chats</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {[m.parameters, m.quantization, gb(m.disk) && `${gb(m.disk)} on disk`, m.loaded ? `awake, ${gb(m.memory)} in memory` : "asleep"].filter(Boolean).join(", ")}
                </p>
              </div>
              {confirm === m.model ? (
                <span data-armed className="flex items-center gap-2 text-xs">
                  <button type="button" onClick={() => void act(m.model, "remove")} className="rounded-md bg-amber-500/15 px-2 py-1 font-semibold text-amber-700 dark:text-amber-400">
                    Delete {gb(m.disk)}?
                  </button>
                  <button type="button" onClick={() => setConfirm(null)} className="font-semibold text-muted-foreground hover:text-foreground">
                    Keep
                  </button>
                </span>
              ) : (
                <span className="flex items-center">
                  <IconButton icon={m.loaded ? "moon" : "sun"} label={m.loaded ? `Put ${m.model} to sleep (free its memory)` : `Wake ${m.model} up (load it now)`} onClick={() => void act(m.model, m.loaded ? "unload" : "load")} disabled={busy !== null} />
                  <IconButton icon="star" label={isDefault(m.model) ? `${m.model} is used for new chats` : `Use ${m.model} for new chats`} onClick={() => setPref("defaultModel", isDefault(m.model) ? null : { provider: "ollama", model: m.model })} tone={isDefault(m.model) ? "accent" : "muted"} pressed={isDefault(m.model)} />
                  <IconButton icon="trash" label={`Remove ${m.model} from Ollama`} onClick={() => setConfirm(m.model)} disabled={busy !== null} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-xs text-amber-700 dark:text-amber-400">{error}</p>}

      <div className="rounded-xl border border-dashed border-muted-foreground/25 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Icon name="plus" size={13} /> Add a model
          </p>
          <Segmented
            label="How to add a model"
            value={tab}
            onChange={(v) => {
              setTab(v as "download" | "file");
              setFormError(null);
            }}
            options={[
              { value: "download", label: "Download" },
              { value: "file", label: "From a file" },
            ]}
          />
        </div>

        {tab === "download" && (
          <div className="flex flex-col gap-3">
            {!online ? (
              <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                Internet access is off, so nothing can be downloaded.{" "}
                <Link href="/settings#section-privacy" onClick={() => announceSection("privacy")} className="font-semibold underline">
                  Turn it on in Privacy
                </Link>
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {catalog ? `This Mac has ${Math.round(catalog.memory / 2 ** 30)} GB of memory. ` : ""}Ollama downloads the model itself; DocuRAG asks it to and shows the progress.
              </p>
            )}
            {catalog && (
              <ul className="grid gap-2 sm:grid-cols-2">
                {catalog.suggestions.map((m) => (
                  <li key={m.model} className="well flex flex-col gap-1.5 rounded-lg p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{m.name}</p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">{m.model}, {gb(m.size)}</p>
                      </div>
                      <span title={FIT[m.fit][2]} className={`flex-shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${FIT[m.fit][1]}`}>{FIT[m.fit][0]}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{m.note}</p>
                    {m.installed ? (
                      <span className="self-start rounded-md bg-muted-foreground/10 px-2 py-1 text-[11px] font-semibold text-muted-foreground">Installed</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void startPull(m.model)}
                        disabled={!online || job?.state === "running"}
                        aria-label={`Download ${m.name} (${gb(m.size)})`}
                        className="flex items-center gap-1.5 self-start rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-on-accent disabled:opacity-50"
                      >
                        <Icon name="download" size={12} /> Download
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (anyModel.trim()) void nameOrLink(anyModel.trim());
              }}
              className="flex gap-2"
            >
              <div className="well flex min-w-0 flex-1 items-center gap-0.5 rounded-lg pr-1">
                <input
                  value={anyModel}
                  onChange={(e) => {
                    setAnyModel(e.target.value);
                    setFormError(null);
                    setLinkInfo(null);
                  }}
                  aria-label="A model name or link"
                  placeholder="A name (qwen3.5:4b) or a link: a Hugging Face page, or a .gguf file"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-xs outline-none"
                />
                <IconButton icon="paste" label="Paste a model name" onClick={() => void pasteInto(setAnyModel, setFormError)} />
              </div>
              <button type="submit" disabled={!anyModel.trim() || !online || job?.state === "running" || looking} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
                {looking ? "Looking it up..." : /^https?:\/\//i.test(anyModel.trim()) ? "Look up" : "Download"}
              </button>
            </form>
            {linkInfo?.kind === "choices" && (
              <div className="well flex flex-col gap-1 rounded-lg p-2.5" role="region" aria-label={`Files in ${linkInfo.repo}`}>
                <p className="px-1 pb-1 text-xs text-muted-foreground">
                  <span className="font-mono font-semibold text-foreground">{linkInfo.repo}</span> has {linkInfo.files.length} GGUF file{linkInfo.files.length === 1 ? "" : "s"}. Smaller files are faster; larger ones answer a little better.
                </p>
                <ul className="flex flex-col divide-y divide-muted-foreground/10">
                  {linkInfo.files.map((f) => (
                    <li key={f.file} className="flex items-center gap-2 px-1 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="truncate font-mono font-semibold">{f.quant ?? f.file}</span>
                          {linkInfo.recommended === f.file && <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-on-accent">Recommended</span>}
                          {f.fit && <span title={FIT[f.fit][2]} className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${FIT[f.fit][1]}`}>{FIT[f.fit][0]}</span>}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">{[gb(f.size), f.quant ? f.file : null, f.split ? "split across several files, which Ollama can't use" : null].filter(Boolean).join(", ")}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => getFile(f)}
                        disabled={!f.usable || job?.state === "running"}
                        aria-label={`Download ${f.file}`}
                        className="flex flex-shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-on-accent disabled:opacity-40"
                      >
                        <Icon name="download" size={12} /> Download
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {linkInfo?.kind === "file" && (
              <div className="well flex items-center gap-3 rounded-lg p-3" role="region" aria-label="File from a link">
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                  <Icon name="file" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs font-semibold">{linkInfo.filename}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    {[linkInfo.size ? gb(linkInfo.size) : "size unknown", `from ${linkInfo.host}`].join(", ")}
                    {linkInfo.fit && <span title={FIT[linkInfo.fit][2]} className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${FIT[linkInfo.fit][1]}`}>{FIT[linkInfo.fit][0]}</span>}
                  </p>
                </div>
                <button type="button" onClick={() => void downloadFile(linkInfo.url)} disabled={job?.state === "running"} className="flex-shrink-0 rounded-md bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-on-accent disabled:opacity-50">
                  Download and add
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "file" && (
          <div className="flex flex-col gap-3">
            {!file ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(false);
                  const f = e.dataTransfer.files[0];
                  if (f) void choose(f);
                }}
                data-over={over}
                className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${over ? "border-accent bg-accent/10" : "border-muted-foreground/25"}`}
              >
                <span className={over ? "text-accent" : "text-muted-foreground"}>
                  <Icon name="upload" size={24} />
                </span>
                <p className="text-sm font-semibold">{over ? "Drop it to add it" : "Drop a .gguf model file here"}</p>
                <button type="button" onClick={() => picker.current?.click()} className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent">
                  <Icon name="folder" size={13} /> Choose a file
                </button>
                <input
                  ref={picker}
                  type="file"
                  accept=".gguf"
                  aria-label="Choose a .gguf model file"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void choose(f);
                    e.target.value = "";
                  }}
                />
                <p className="max-w-md text-[11px] text-muted-foreground">A model file you already have, for example one from Hugging Face or LM Studio. It stays on this Mac.</p>
              </div>
            ) : (
              <div className="well flex flex-col gap-2.5 rounded-xl p-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                    <Icon name="file" size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{gb(file.size) || `${num(file.size)} bytes`}</p>
                  </div>
                  {sent === null && (
                    <button
                      type="button"
                      onClick={() => {
                        setFile(null);
                        setRoom(null);
                        setFormError(null);
                      }}
                      className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                    >
                      Choose another
                    </button>
                  )}
                </div>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Name in Ollama</span>
                  <input
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setNameTouched(true);
                      setFormError(null);
                    }}
                    spellCheck={false}
                    disabled={sent !== null}
                    className="rounded-lg bg-background/60 px-3 py-2 font-mono text-xs"
                  />
                </label>
                {room && <p className="text-[11px] text-muted-foreground">Needs about {gb(room.needs)} free while it&rsquo;s added ({gb(room.free)} is free); the temporary copy is deleted afterward.</p>}
                {sent !== null ? (
                  <div className="flex flex-col gap-1.5" role="status">
                    <div className="flex items-center justify-between text-xs">
                      <span>Uploading to DocuRAG on this Mac: {Math.floor(sent * 100)}%</span>
                      <button type="button" onClick={() => xhr.current?.abort()} className="font-semibold text-muted-foreground hover:text-foreground">
                        Cancel
                      </button>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted-foreground/15" role="progressbar" aria-label="Uploading the model file" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(sent * 100)}>
                      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(2, sent * 100)}%` }} />
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={upload} disabled={!room || !name.trim() || job?.state === "running"} className="self-start rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
                    Add to Ollama
                  </button>
                )}
              </div>
            )}
            <details className="text-xs">
              <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">Have the file&rsquo;s path? Add it without the temporary copy</summary>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <div className="flex min-w-0 flex-[3] items-center gap-1 rounded-lg well pr-1">
                  <input
                    value={path}
                    onChange={(e) => {
                      setPath(e.target.value);
                      setFormError(null);
                    }}
                    onBlur={() => void suggest(path)}
                    aria-label="Path to a .gguf file"
                    placeholder="/Users/you/Downloads/model.gguf"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-xs outline-none"
                  />
                  <IconButton icon="paste" label="Paste a path" onClick={() => void pasteInto((v) => { setPath(v); void suggest(v); }, setFormError)} />
                </div>
                <input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameTouched(true);
                    setFormError(null);
                  }}
                  aria-label="Name in Ollama (for a path)"
                  placeholder="name in Ollama"
                  spellCheck={false}
                  className="well min-w-0 flex-[2] rounded-lg px-3 py-2 font-mono text-xs"
                />
                <button type="button" onClick={() => void startImport()} disabled={!path.trim() || job?.state === "running"} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
                  Add from path
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">To copy a path: in Finder, hold Option and right-click the file, then choose Copy &ldquo;&hellip;&rdquo; as Pathname. A name is suggested from the file.</p>
            </details>
          </div>
        )}

        {formError && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{formError}</p>}
        {job && (
          <div className={`mt-3 rounded-lg px-3 py-2 text-xs ${job.state === "error" || job.state === "cancelled" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-accent/10"}`} role="status">
            {job.state === "running" && (job.kind === "pull" || (job.kind === "link" && job.step === "download")) && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    Downloading <span className="font-mono font-semibold">{job.model}</span>{job.kind === "link" ? " from the link" : ""}
                    {job.total ? `: ${gb(job.completed)} of ${gb(job.total)}, ${Math.floor(((job.completed ?? 0) / job.total) * 100)}%` : `: ${job.status}`}
                  </span>
                  <button type="button" onClick={() => void cancelPull()} className="flex-shrink-0 font-semibold text-muted-foreground hover:text-foreground">
                    Cancel
                  </button>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted-foreground/15" role="progressbar" aria-label={`Downloading ${job.model}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.total ? Math.floor(((job.completed ?? 0) / job.total) * 100) : 0}>
                  <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${job.total ? ((job.completed ?? 0) / job.total) * 100 : 2}%` }} />
                </div>
              </div>
            )}
            {job.state === "running" && job.kind !== "pull" && !(job.kind === "link" && job.step === "download") && (
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none" aria-hidden="true" />
                {job.step === "upload" ? "Receiving the file..." : job.step === "copy" ? `Copying the file into Ollama (${gb(job.size)})...` : `Creating ${job.model}...`}
              </span>
            )}
            {job.state === "done" && <span className="font-semibold text-accent">{job.kind === "pull" || job.kind === "link" ? "Downloaded" : "Added"} {job.model}. It&rsquo;s in the model menu now.</span>}
            {job.state === "cancelled" && <span>{job.message ?? `Download of ${job.model} cancelled.`}</span>}
            {job.state === "error" && job.message}
          </div>
        )}
      </div>
    </Block>
  );
}

// ---------- Cloud API keys ----------
function KeyCard({ row, store, onChange, onReplace }: { row: KeyRow; store: string | null; onChange: (s: KeyStatus) => void; onReplace: (provider: string) => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useDisarm(confirm, () => setConfirm(false));
  const [howTo, setHowTo] = useState(false);

  // A shown key hides itself again after REVEAL_SECONDS (one timer, from the moment it was shown).
  const hideAt = useRef(0);
  useEffect(() => {
    if (!shown) return;
    const t = setInterval(() => {
      const secondsLeft = Math.ceil((hideAt.current - Date.now()) / 1000);
      if (secondsLeft <= 0) setShown(null);
      else setLeft(secondsLeft);
    }, 250);
    return () => clearInterval(t);
  }, [shown]);

  const revealRequest = () => api<{ key: string }>(`/keys/${row.provider}/reveal`, { method: "POST" }).then((d) => d.key);
  async function toggleShow() {
    if (shown) return setShown(null);
    try {
      const key = await revealRequest();
      hideAt.current = Date.now() + REVEAL_SECONDS * 1000;
      setLeft(REVEAL_SECONDS);
      setShown(key);
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't show it." });
    }
  }
  async function copy() {
    try {
      // Safari only allows writing to the clipboard during the click itself, so
      // the clipboard is handed a promise of the key rather than awaiting it first.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": revealRequest().then((k) => new Blob([k], { type: "text/plain" })) })]);
      } else {
        await navigator.clipboard.writeText(await revealRequest());
      }
      setNote({ ok: true, text: "Copied. Paste it only where you need it." });
    } catch {
      setNote({ ok: false, text: "The browser didn't allow copying; use Show and select it instead." });
    }
  }
  async function check() {
    setBusy("check");
    setNote(null);
    try {
      const r = await api<{ ok: boolean; message: string }>(`/keys/${row.provider}/check`, { method: "POST" });
      setNote({ ok: r.ok, text: r.message });
    } catch {
      setNote({ ok: false, text: "Couldn't check it; is the API running?" });
    } finally {
      setBusy(null);
    }
  }
  async function remove() {
    const fromStore = row.source === "store";
    setConfirm(false);
    setBusy("remove");
    setShown(null);
    try {
      const next = await api<KeyStatus>(`/keys/${row.provider}${fromStore ? "" : "/env"}`, { method: "DELETE" });
      const now = next.providers.find((r) => r.provider === row.provider);
      onChange(next);
      if (now?.source) {
        setNote({
          ok: true,
          text: now.source === "env"
            ? `Removed from the Keychain. DocuRAG now uses the key in your .env file, ending in ${now.ends}; remove that too if you don't want it.`
            : `Removed from the Keychain. A key set outside DocuRAG (ending in ${now.ends}) is used now.`,
        });
      }
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't remove it." });
    } finally {
      setBusy(null);
    }
  }

  const where = row.source === "store" ? (store === "macOS Keychain" ? "Keychain" : "Secure store") : row.source === "env" ? ".env file" : "Set outside DocuRAG";
  const masked = `${"•".repeat(12)}${row.ends ?? ""}`;
  return (
    <li className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
          <Icon name="key" size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {row.name}
            <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${row.source === "store" ? "bg-accent/15 text-accent" : "bg-muted-foreground/10 text-muted-foreground"}`}>{where}</span>
            {row.overrides_env && <span className="text-[10px] font-normal text-muted-foreground">used instead of the other one</span>}
          </p>
          <p className="flex items-center gap-2 truncate font-mono text-xs text-muted-foreground">
            <span className={shown ? "select-all text-foreground" : ""}>{shown ?? masked}</span>
            {shown && <span className="font-sans tabular-nums">hides in {left} s</span>}
          </p>
        </div>
        {confirm ? (
          <span data-armed className="flex items-center gap-2 text-xs">
            <button type="button" onClick={() => void remove()} className="rounded-md bg-amber-500/15 px-2 py-1 font-semibold text-amber-700 dark:text-amber-400">
              {row.source === "env" ? "Remove from .env?" : "Remove it?"}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="font-semibold text-muted-foreground hover:text-foreground">
              Keep
            </button>
          </span>
        ) : (
          <span className="flex items-center">
            <IconButton icon={shown ? "eye-off" : "eye"} label={shown ? "Hide the key" : `Show the ${row.name} key`} onClick={() => void toggleShow()} pressed={!!shown} />
            <IconButton icon="copy" label={`Copy the ${row.name} key`} onClick={() => void copy()} />
            <IconButton icon="shield-check" label={`Check the ${row.name} key with ${row.name}`} onClick={() => void check()} disabled={busy !== null} />
            {store && <IconButton icon="pencil" label={`Replace the ${row.name} key`} onClick={() => onReplace(row.provider)} />}
            {row.source === "environment" ? (
              <IconButton icon="info" label="How to remove this key" onClick={() => setHowTo((v) => !v)} pressed={howTo} />
            ) : (
              <IconButton icon="trash" label={`Remove the ${row.name} key`} onClick={() => setConfirm(true)} disabled={busy !== null} />
            )}
          </span>
        )}
      </div>
      {busy === "check" && <p className="pl-11 text-xs text-muted-foreground">Checking with {row.name}...</p>}
      {howTo && <p className="pl-11 text-xs text-muted-foreground">It&rsquo;s set in your shell or Docker&rsquo;s settings. Remove <code className="font-mono">{row.variable}</code> there and restart DocuRAG.</p>}
      {note && <p className={`pl-11 text-xs ${note.ok ? "text-accent" : "text-amber-700 dark:text-amber-400"}`}>{note.text}</p>}
    </li>
  );
}

function CloudKeys() {
  const [keys, setKeys] = useState<KeyStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [provider, setProvider] = useState("anthropic");
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    api<KeyStatus>("/keys")
      .then((d) => !cancelled && setKeys(d))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const next = await api<KeyStatus>(`/keys/${provider}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: value }) });
      setKeys(next);
      setValue("");
      setVisible(false);
      setSaved(next.providers.find((r) => r.provider === provider)?.name ?? provider);
      // Move on to a provider without a key, so the composer isn't left on "Replace".
      const nextEmpty = next.providers.find((r) => !r.source);
      if (nextEmpty) setProvider(nextEmpty.provider);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save it.");
    } finally {
      setSaving(false);
    }
  }
  function replace(p: string) {
    setProvider(p);
    setError(null);
    setSaved(null);
    field.current?.focus();
    field.current?.scrollIntoView({ block: "nearest" });
  }

  const added = (keys?.providers ?? []).filter((r) => r.source);
  const chosen = keys?.providers.find((r) => r.provider === provider);
  return (
    <Block
      title="Cloud API keys"
      description={
        failed
          ? "Start the API to manage keys."
          : keys?.store
            ? `Kept in your ${keys.store}, never in the browser or a project file, and sent only to their own provider.`
            : keys
              ? "There's no secure store on this system (as in Docker), so keys come from the .env file."
              : "Loading..."
      }
    >
      {keys?.store && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) void save();
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <select
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setError(null);
              setSaved(null);
            }}
            aria-label="Provider"
            className="well rounded-lg px-3 py-2 text-sm sm:w-44"
          >
            {keys.providers.map((r) => (
              <option key={r.provider} value={r.provider}>
                {r.name}
                {r.source ? " (replace)" : ""}
              </option>
            ))}
          </select>
          <div className="well flex min-w-0 flex-1 items-center gap-0.5 rounded-lg pr-1">
            <input
              ref={field}
              type={visible ? "text" : "password"}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
                setSaved(null);
              }}
              autoComplete="off"
              spellCheck={false}
              aria-label={`${chosen?.name ?? "Provider"} API key`}
              placeholder={`Paste your ${chosen?.name ?? ""} API key`}
              className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-sm outline-none"
            />
            <IconButton icon={visible ? "eye-off" : "eye"} label={visible ? "Hide what you typed" : "Show what you typed"} onClick={() => setVisible((v) => !v)} pressed={visible} />
            <IconButton icon="paste" label="Paste the key" onClick={() => void pasteInto((v) => { setValue(v); setError(null); }, setError)} />
          </div>
          <button type="submit" disabled={!value.trim() || saving} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent disabled:opacity-50">
            {saving ? "Saving..." : chosen?.source ? "Replace" : "Save"}
          </button>
        </form>
      )}
      {error && <p className="text-xs text-amber-700 dark:text-amber-400">{error}</p>}
      {saved && <p className="text-xs text-accent">Saved the {saved} key. Use the shield to check it.</p>}
      {keys &&
        (added.length ? (
          <ul className="well flex flex-col divide-y divide-muted-foreground/10 rounded-xl">
            {added.map((row) => (
              <KeyCard key={row.provider} row={row} store={keys.store} onChange={setKeys} onReplace={replace} />
            ))}
          </ul>
        ) : (
          <p className="well rounded-xl px-3 py-2.5 text-xs text-muted-foreground">No keys yet. Local models need none.</p>
        ))}
    </Block>
  );
}

// ---------- The section ----------
export function ModelsAndKeys() {
  const { prefs, setPref, providers } = useChat();
  const options = (providers ?? []).filter((p) => p.available).flatMap((p) => p.models.map((m) => ({ provider: p.provider, model: m })));
  const current = prefs.defaultModel ? `${prefs.defaultModel.provider}|${prefs.defaultModel.model}` : "";
  const unavailable = prefs.defaultModel && !options.some((o) => `${o.provider}|${o.model}` === current);

  return (
    <div className="flex flex-col gap-7">
      <Block title="Defaults" description="How new chats start, and whether thinking models think first.">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="default-model" className="text-sm">
            New chats start with
          </label>
          <select
            id="default-model"
            value={current}
            onChange={(e) => {
              const [provider, ...rest] = e.target.value.split("|");
              setPref("defaultModel", e.target.value ? { provider, model: rest.join("|") } : null);
            }}
            className="well w-full max-w-sm rounded-lg px-3 py-2 text-sm"
          >
            <option value="">The model I used last</option>
            {options.map((o) => (
              <option key={`${o.provider}|${o.model}`} value={`${o.provider}|${o.model}`}>
                {o.model} ({(PROVIDER_LABEL[o.provider] ?? o.provider).replace(/\s*\(local\)$/, ", local")})
              </option>
            ))}
            {unavailable && <option value={current}>{prefs.defaultModel!.model} (not available now)</option>}
          </select>
        </div>
        <SwitchRow
          label="Let thinking models think"
          checked={prefs.think}
          onChange={(v) => setPref("think", v)}
          hint="Models like Qwen3.5 can reason before answering: sometimes better on hard questions, but far slower (about 24 times in a test with a 9B model). Models that can't think are unaffected."
        />
      </Block>
      <LocalModels />
      <CloudKeys />
    </div>
  );
}
