// Small stores read through React's useSyncExternalStore. The server and the
// first (hydration) render see `initial`; right after, the browser switches to
// the saved value, without a hydration mismatch or a setState in an effect.

export type SaveStatus = "ok" | "trimmed" | "failed";

export type Store<T> = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => T;
  getServerSnapshot: () => T;
  set: (next: T | ((prev: T) => T)) => void;
};

type PersistOptions<T> = {
  revive?: (raw: unknown) => T | null; // validate/upgrade saved data; null = ignore it
  shrink?: (value: T) => T; // smaller version to try when storage is full
  onSave?: (status: SaveStatus) => void;
};

// A value kept in localStorage under `key`, synced across open tabs.
export function createPersistentStore<T>(key: string, initial: T, options: PersistOptions<T> = {}): Store<T> {
  let value = initial;
  let loaded = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  function read(): T {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return initial;
      const parsed: unknown = JSON.parse(raw);
      return options.revive ? (options.revive(parsed) ?? initial) : (parsed as T);
    } catch {
      return initial; // unreadable or corrupted: start fresh
    }
  }

  function load() {
    if (loaded || typeof window === "undefined") return;
    value = read();
    loaded = true;
  }

  function save() {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      options.onSave?.("ok");
      return;
    } catch {
      // usually storage full; try the smaller version below
    }
    if (options.shrink) {
      try {
        window.localStorage.setItem(key, JSON.stringify(options.shrink(value)));
        options.onSave?.("trimmed");
        return;
      } catch {
        // still too big
      }
    }
    options.onSave?.("failed");
  }

  function onStorage(e: StorageEvent) {
    if (e.key !== key) return;
    value = read(); // another tab saved
    notify();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener("storage", onStorage);
      };
    },
    getSnapshot() {
      load();
      return value;
    },
    getServerSnapshot() {
      return initial;
    },
    set(next) {
      load();
      value = typeof next === "function" ? (next as (prev: T) => T)(value) : next;
      save();
      notify();
    },
  };
}

// A value kept in memory only (not saved).
export function createMemoryStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => value,
    getServerSnapshot: () => initial,
    set(next) {
      const updated = typeof next === "function" ? (next as (prev: T) => T)(value) : next;
      if (Object.is(updated, value)) return;
      value = updated;
      listeners.forEach((l) => l());
    },
  };
}
