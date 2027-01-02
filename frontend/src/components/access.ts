// DocuRAG's API refuses any request without its access key (see core/access.py).
// The launcher opens the app with the key in the link (…/#key=…): it's taken
// from there at once, removed from the address bar, kept in this browser, and
// sent with every request to the API. Other programs and accounts on this
// machine don't have it, so they can't read your documents or activity.

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
export const KEY_HEADER = "X-DocuRAG-Key";
const STORE = "docurag.key.v1";

let key = "";
let refused = false; // the API said the key is missing or wrong
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function accessKey(): string {
  return key;
}

// Saves a key (or a whole link with #key=…) in this browser.
export function setAccessKey(value: string) {
  const found = value.match(/(?:#|&|^)key=([A-Za-z0-9_-]{20,})/) ?? value.trim().match(/^([A-Za-z0-9_-]{20,})$/);
  if (!found) return false;
  key = found[1];
  refused = false;
  try {
    localStorage.setItem(STORE, key);
  } catch {
    // storage blocked: the key lasts until the page closes
  }
  notify();
  return true;
}

// Whether the API refused this browser's key, for the notice that asks for it.
export function subscribeAccess(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const accessRefused = () => refused;

const toApi = (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return url.startsWith(API_URL);
};

// Runs once, when the app's code loads in the browser (before any component fetches).
if (typeof window !== "undefined" && !(window as unknown as { __docuragAccess?: boolean }).__docuragAccess) {
  (window as unknown as { __docuragAccess?: boolean }).__docuragAccess = true;
  try {
    key = localStorage.getItem(STORE) ?? "";
  } catch {
    key = "";
  }
  if (/(?:^#|&)key=/.test(window.location.hash)) {
    setAccessKey(window.location.hash);
    const rest = window.location.hash.replace(/(?:^#|&)key=[A-Za-z0-9_-]*/, "").replace(/^&/, "");
    window.history.replaceState(null, "", window.location.pathname + window.location.search + (rest ? `#${rest}` : ""));
  }
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!toApi(input)) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (key) headers.set(KEY_HEADER, key);
    const res = await original(input, { ...init, headers });
    if (res.status === 401 && !refused) {
      refused = true;
      notify();
    }
    return res;
  };
}
