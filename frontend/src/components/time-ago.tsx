"use client";

import { useSyncExternalStore } from "react";
import { exactWhen, formatWhen, type WhenPrefs } from "./dates";

// One shared clock, ticking every 10 s while anything shows a relative time.
// The server render and the first browser render see 0 and show nothing, so
// relative times never cause a hydration mismatch.
let now = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 10_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

// The shared clock's current time (0 until the first browser render, then ticking every 10 s).
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => 0);
}

// A message's time in the chosen format. With a relative format, the exact date
// and time show on hover only when "Show the time of day" is on in Settings.
export function TimeAgo({ at, prefs, className = "" }: { at?: number; prefs: WhenPrefs; className?: string }) {
  const current = useNow();
  if (!at || !current) return null;
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={prefs.dateFormat === "relative" && prefs.showClock ? exactWhen(at, prefs) : undefined}
      className={`text-xs text-muted-foreground ${className}`}
    >
      {formatWhen(at, prefs, current)}
    </time>
  );
}
