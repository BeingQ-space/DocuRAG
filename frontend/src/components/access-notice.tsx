"use client";

// Shown when the API refuses this browser's access key: how to get back in.
import { useEffect, useState, useSyncExternalStore } from "react";
import { accessRefused, API_URL, setAccessKey, subscribeAccess } from "./access";
import { useDisarm } from "./ui-controls";

export function AccessNotice() {
  const refused = useSyncExternalStore(subscribeAccess, accessRefused, () => false);
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState(false);
  if (!refused) return null;
  const save = () => {
    if (setAccessKey(value)) window.location.reload();
    else setProblem(true);
  };
  return (
    <div role="alertdialog" aria-labelledby="access-title" className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm">
      <div className="glass-menu flex w-full max-w-lg flex-col gap-3 rounded-2xl p-5 text-sm">
        <h2 id="access-title" className="text-base font-bold">DocuRAG needs its access key</h2>
        <p className="text-muted-foreground">
          The API answers only this browser, once it has DocuRAG&apos;s access key, so other programs and accounts on this
          machine can&apos;t read your documents or activity. Open the link <code>./scripts/serve.sh</code> printed, or get it with:
        </p>
        <pre className="well overflow-x-auto rounded-lg px-3 py-2 font-mono text-xs">uv run python -m docurag.core.access</pre>
        <label htmlFor="access-key" className="text-muted-foreground">
          Or paste the link or the key here:
        </label>
        <div className="flex gap-2">
          <input
            id="access-key"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setProblem(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && save()}
            className="well min-w-0 flex-1 rounded-lg px-3 py-2 font-mono text-xs"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" onClick={save} disabled={!value.trim()} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent disabled:opacity-50">
            Use it
          </button>
        </div>
        {problem && <p role="alert" className="text-xs text-red-500">That isn&apos;t a DocuRAG link or key.</p>}
      </div>
    </div>
  );
}

// Settings > Privacy: the access key, and whether DocuRAG's files are yours alone.
export function AccessSettings() {
  const [confirm, setConfirm] = useState(false);
  useDisarm(confirm, () => setConfirm(false));
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [exposed, setExposed] = useState<string[] | null>(null);
  const [filesNote, setFilesNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/access/files`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => !cancelled && setExposed(d.exposed))
      .catch(() => !cancelled && setFilesNote("Start the API to check your files."));
    return () => {
      cancelled = true;
    };
  }, []);

  async function newKey() {
    if (!confirm) {
      setConfirm(true);
      setTimeout(() => setConfirm(false), 4000);
      return;
    }
    setConfirm(false);
    try {
      const res = await fetch(`${API_URL}/access/key`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      setAccessKey((await res.json()).key);
      setKeyNote("Made a new key. This browser has it; any other browser needs the new link.");
    } catch {
      setKeyNote("Couldn't make a new key. Is the API running?");
    }
  }

  async function limit() {
    try {
      const res = await fetch(`${API_URL}/access/files`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const left: string[] = (await res.json()).exposed;
      setExposed(left);
      setFilesNote(left.length ? "Some files couldn't be changed (they may belong to another account)." : "Done: only your account can read them now.");
    } catch {
      setFilesNote("Couldn't change them. Is the API running?");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Access key</span>
        <span className="text-xs text-muted-foreground">
          Every request to DocuRAG&apos;s API needs its key, and this browser has it, so other programs and accounts on this machine can&apos;t read your documents or activity. Make a new one if you think someone else got it; other browsers then need the new link.
        </span>
        <button type="button" data-armed={confirm || undefined} onClick={() => void newKey()} className={`w-fit rounded-lg px-3 py-1.5 text-xs font-semibold ${confirm ? "bg-red-500/15 text-red-500" : "border border-accent/30 bg-accent/10 text-accent"}`}>
          {confirm ? "Click again to make a new key" : "Make a new key"}
        </button>
        {keyNote && <span role="status" className="text-xs text-muted-foreground">{keyNote}</span>}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Your files</span>
        <span className="text-xs text-muted-foreground">
          {exposed === null
            ? "Checking..."
            : exposed.length === 0
              ? "Your documents, index, settings, and .env are readable only by your account."
              : `${exposed.length}${exposed.length === 50 ? "+" : ""} of DocuRAG's files or folders can be read by other accounts on this machine, such as ${exposed.slice(0, 3).join(", ")}.`}
        </span>
        {exposed !== null && exposed.length > 0 && (
          <button type="button" onClick={() => void limit()} className="w-fit rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent">
            Limit them to my account
          </button>
        )}
        {filesNote && <span role="status" className="text-xs text-muted-foreground">{filesNote}</span>}
      </div>
    </div>
  );
}
