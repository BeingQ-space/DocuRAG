"use client";

// The answer being made, step by step, in place of a generic "Thinking...":
// the current step with its elapsed time, and the steps already done.
import { useEffect, useState } from "react";
import { useChat } from "./chat-context";
import { Icon } from "./icons";
import { stepLabel } from "./progress";

const fmt = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

// performance.now(), refreshed while something is running (set in an effect, never during render).
export function useTicker(active: boolean, every = 200) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(performance.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, every);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [active, every]);
  return now;
}

function useCurrent() {
  const { progress, selection } = useChat();
  const model = selection?.model ?? "the model";
  const running = [...progress].reverse().find((s) => s.state === "running") ?? null;
  const done = progress.filter((s) => s.state === "done");
  const label = running ? stepLabel(running, model) : progress.length ? "Checking citations" : "Sending your question";
  return { model, running, done, label };
}

// Chat view.
export function LiveProgress() {
  const { model, running, done, label } = useCurrent();
  const now = useTicker(true);
  const elapsed = running && now !== null ? (now - running.startedAt) / 1000 : null;
  return (
    <div className="flex w-full flex-col gap-2 px-1">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className="relative flex h-2.5 w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/50 motion-reduce:animate-none" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent" />
        </span>
        <p role="status" aria-live="polite" className="min-w-0 text-sm font-semibold">
          {label}
        </p>
        {elapsed !== null && <span aria-hidden="true" className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{elapsed.toFixed(1)}&nbsp;s</span>}
      </div>
      {done.length > 0 && (
        <ol aria-label="Done so far" className="flex flex-wrap gap-1.5 pl-5">
          {done.map((s, i) => (
            <li key={i} className="flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-muted-foreground">
              <span className="text-accent">
                <Icon name="check" size={11} />
              </span>
              <span className="max-w-[22rem] truncate">{stepLabel(s, model)}</span>
              {s.ms != null && <span className="tabular-nums opacity-70">{fmt(s.ms)}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// Terminal view: the same steps as comment lines.
export function TerminalProgress() {
  const { model, done, label } = useCurrent();
  return (
    <div className="text-muted-foreground">
      {done.map((s, i) => (
        <div key={i}>
          # {stepLabel(s, model).toLowerCase()}
          {s.ms != null ? ` (${fmt(s.ms)})` : ""}
        </div>
      ))}
      <div role="status" aria-live="polite">
        # {label.toLowerCase()} ...
      </div>
    </div>
  );
}
