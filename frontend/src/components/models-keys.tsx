"use client";

// Settings > Models & keys, in three blocks: defaults for new chats, the local
// models installed in Ollama (wake, sleep, remove, add from a file), and cloud
// API keys kept in the macOS Keychain (add, show, copy, check, replace, remove).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL, PROVIDER_LABEL, useChat } from "./chat-context";
import { Icon } from "./icons";
import { SwitchRow } from "./ui-controls";

type KeyRow = { provider: string; name: string; variable: string; source: "store" | "env" | "environment" | null; ends: string | null; overrides_env: boolean };
type KeyStatus = { store: string | null; providers: KeyRow[] };
type LocalModel = { model: string; disk: number; parameters: string | null; quantization: string | null; family: string | null; loaded: boolean; memory: number | null };
type Job = { id: string; model: string; state: "running" | "done" | "error"; step: "copy" | "create" | "done"; size: number; message: string | null };

const gb = (n: number | null | undefined) => (n ? `${(n / 1e9).toFixed(1)} GB` : "");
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
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  async function refresh() {
    try {
      setList(await api("/models/local"));
    } catch {
      setList({ reachable: false, models: [], reason: "The API isn't reachable." });
    }
  }
  useEffect(() => {
    let cancelled = false;
    api<{ reachable: boolean; models: LocalModel[] }>("/models/local")
      .then((d) => !cancelled && setList(d))
      .catch(() => !cancelled && setList({ reachable: false, models: [], reason: "The API isn't reachable." }));
    return () => {
      cancelled = true;
    };
  }, []);

  // While an import runs: follow it, then refresh the lists.
  useEffect(() => {
    if (!job || job.state !== "running") return;
    const t = setInterval(async () => {
      try {
        const next = await api<Job>(`/models/ollama/import/${job.id}`);
        setJob(next);
        if (next.state === "done") {
          void refresh();
          reloadModels();
          setPath(""); // ready for another, with no accidental second import
          setName("");
          setNameTouched(false);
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
                <span className="flex items-center gap-2 text-xs">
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
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
          <Icon name="plus" size={13} /> Add a model from a file
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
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
            aria-label="Name in Ollama"
            placeholder="name in Ollama"
            spellCheck={false}
            className="well min-w-0 flex-[2] rounded-lg px-3 py-2 font-mono text-xs"
          />
          <button type="button" onClick={() => void startImport()} disabled={!path.trim() || job?.state === "running"} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
            Add to Ollama
          </button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          A GGUF file from Hugging Face or another app. To get its path: in Finder, hold Option and right-click the file, then choose Copy &ldquo;&hellip;&rdquo; as Pathname. Ollama keeps its own copy, so it needs that much free space; you can delete the original afterward.
        </p>
        {formError && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{formError}</p>}
        {job && (
          <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${job.state === "error" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-accent/10"}`} role="status">
            {job.state === "running" && (
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none" aria-hidden="true" />
                {job.step === "copy" ? `Copying the file into Ollama (${gb(job.size)})...` : `Creating ${job.model}...`}
              </span>
            )}
            {job.state === "done" && <span className="font-semibold text-accent">Added {job.model}. It&rsquo;s in the model menu now.</span>}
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
          <span className="flex items-center gap-2 text-xs">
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
