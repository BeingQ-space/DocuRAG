import { useSyncExternalStore } from "react";
// Every date and time DocuRAG shows or copies goes through here, following
// Settings > Date & time: the format, the time zone, whether the time of day
// appears at all (off by default), and the region and clock (see locale.ts).
import type { Settings } from "./chat-context";
import { hour12, locale } from "./locale";

export type WhenPrefs = Pick<Settings, "timeZone" | "dateFormat" | "showClock">;

// "just now", "40 seconds ago", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago".
export function timeAgo(at: number, current: number): string {
  const formatter = new Intl.RelativeTimeFormat(locale() ?? "en", { numeric: "auto" });
  const seconds = Math.round((at - current) / 1000);
  if (Math.abs(seconds) < 10) return "just now";
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(seconds / 3600);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(seconds / 86400), "day");
}

function toMs(when: string | number | null | undefined): number | null {
  if (when === null || when === undefined || when === "") return null;
  const at = typeof when === "number" ? when : Date.parse(when);
  return Number.isNaN(at) ? null : at;
}

// The date, and the time of day only when that's switched on. Never relative.
export function exactWhen(when: string | number | null | undefined, prefs: WhenPrefs): string {
  const at = toMs(when);
  if (at === null) return "–";
  const timeZone = prefs.timeZone === "local" ? undefined : prefs.timeZone;
  if (prefs.dateFormat === "iso") {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(at)
        .map((p) => [p.type, p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}${prefs.showClock ? ` ${parts.hour}:${parts.minute}` : ""}`;
  }
  return new Intl.DateTimeFormat(locale(), {
    timeZone,
    dateStyle: "medium",
    ...(prefs.showClock ? { timeStyle: "short" as const, ...(hour12() === undefined ? {} : { hour12: hour12() }) } : {}),
  }).format(at);
}

// In the chosen format: relative ("5 minutes ago"), or the date (with the time of day if on).
// `now` is the shared clock (0 until the first browser render: relative times wait for it).
export function formatWhen(when: string | number | null | undefined, prefs: WhenPrefs, now: number): string {
  const at = toMs(when);
  if (at === null) return "–";
  if (prefs.dateFormat === "relative") return now ? timeAgo(at, now) : "–";
  return exactWhen(at, prefs);
}

// For copies and exports: nothing unless "Times in copies and exports" is on.
export function copyWhen(when: string | number | null | undefined, prefs: WhenPrefs & Pick<Settings, "timesInCopies">): string | null {
  if (!prefs.timesInCopies || toMs(when) === null) return null;
  return exactWhen(when, prefs);
}

// Every time zone this browser knows, for the Settings picker. The build's list
// (Node's) and the browser's differ, so pages are prebuilt with none and the
// browser fills them in after hydration (useTimeZones), without a mismatch.
let zonesCache: string[] | null = null;
const NO_ZONES: string[] = [];
export function timeZones(): string[] {
  if (zonesCache) return zonesCache;
  try {
    zonesCache = Intl.supportedValuesOf("timeZone");
  } catch {
    zonesCache = NO_ZONES;
  }
  return zonesCache;
}
const noop = () => () => {};
export function useTimeZones(): string[] {
  return useSyncExternalStore(noop, timeZones, () => NO_ZONES);
}
