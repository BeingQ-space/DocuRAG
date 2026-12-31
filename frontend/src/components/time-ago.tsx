"use client";

import { useSyncExternalStore } from "react";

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

const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

// "just now", "40 seconds ago", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago".
export function timeAgo(at: number, current: number): string {
  const seconds = Math.round((at - current) / 1000);
  if (Math.abs(seconds) < 10) return "just now";
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(seconds / 3600);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(seconds / 86400), "day");
}

// The shared clock's current time (0 until the first browser render, then ticking every 10 s).
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => 0);
}

// Relative time with the exact date and time on hover; nothing for old messages without a time.
export function TimeAgo({ at, className = "" }: { at?: number; className?: string }) {
  const current = useNow();
  if (!at || !current) return null;
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()} className={`text-xs text-muted-foreground ${className}`}>
      {timeAgo(at, current)}
    </time>
  );
}
