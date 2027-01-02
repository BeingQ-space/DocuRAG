// Region and clock from Settings > Date & time, used for every number, date,
// and time DocuRAG shows. The app's words stay English ("5 minutes ago"); the
// region only changes conventions: date order, month style, separators, clock.
//
// The chat provider applies the choice while it renders, before anything below
// it renders, so every view reads the same values. On the server and during
// hydration it sees the default settings, so the two renders agree.

export type Clock = "region" | "12" | "24";

// Regions offered in Settings: English with each region's conventions.
// (Checked to resolve to themselves in the browser's date and number formats.)
export const REGIONS = ["US", "GB", "CA", "AU", "NZ", "IE", "IN", "ZA", "SG", "150", "DE", "NL", "SE", "FI", "DK", "AT", "CH", "BE", "FR", "ES", "IT"];

let current: { locale: string | undefined; hour12: boolean | undefined } = { locale: undefined, hour12: undefined };

export function applyRegion(region: string, clock: Clock) {
  current = {
    locale: region && region !== "system" && REGIONS.includes(region) ? `en-${region}` : undefined,
    hour12: clock === "12" ? true : clock === "24" ? false : undefined,
  };
}

// The chosen locale (undefined: this computer's), and the chosen clock (undefined: the region's).
export const locale = () => current.locale;
export const hour12 = () => current.hour12;

// A number in the region's style: 12,345 or 12.345 or 12 345.
export function num(value: number, digits?: number): string {
  return value.toLocaleString(current.locale, digits === undefined ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// How long something took: "850 ms", "37.6 s".
export function duration(ms: number): string {
  return ms < 1000 ? `${num(Math.round(ms))} ms` : `${num(ms / 1000, 1)} s`;
}

// "Germany", "United Kingdom", "Europe", for the Settings menu.
export function regionName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
