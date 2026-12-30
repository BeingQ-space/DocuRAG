"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

// No-op subscription: we only need to know server vs client, nothing changes after.
const subscribe = () => () => {};

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // False on the server and during hydration, true after. Avoids a hydration
  // mismatch (the server doesn't know the saved theme) without setState in an effect.
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (!mounted) return null;

  const base =
    "flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors duration-200";
  const active = "bg-accent text-white dark:text-[#0B1220]";
  const inactive = "text-muted-foreground";

  return (
    <div role="group" aria-label="Theme" className="glass inline-flex rounded-xl p-0.5">
      <button
        type="button"
        aria-pressed={theme === "light"}
        onClick={() => setTheme("light")}
        className={`${base} ${theme === "light" ? active : inactive}`}
      >
        Light
      </button>
      <button
        type="button"
        aria-pressed={theme === "dark"}
        onClick={() => setTheme("dark")}
        className={`${base} ${theme === "dark" ? active : inactive}`}
      >
        Dark
      </button>
    </div>
  );
}
