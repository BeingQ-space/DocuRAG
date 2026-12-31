// Formats a stored UTC timestamp the way Settings > Privacy says: in the chosen
// time zone ("local" = this browser's) and format. Only used when file dates are on.
import type { Settings } from "./chat-context";
import { timeAgo } from "./time-ago";

export function formatWhen(iso: string | null | undefined, prefs: Pick<Settings, "timeZone" | "dateFormat">, now: number): string {
  if (!iso) return "–";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "–";
  if (prefs.dateFormat === "relative") return now ? timeAgo(at, now) : "–"; // the clock starts after the first render
  const timeZone = prefs.timeZone === "local" ? undefined : prefs.timeZone;
  if (prefs.dateFormat === "iso") {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(at)
        .map((p) => [p.type, p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    dateStyle: "medium",
    ...(prefs.dateFormat === "datetime" ? { timeStyle: "short" as const } : {}),
  }).format(at);
}

// Every time zone this browser knows, for the Settings picker.
export function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
}
