"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Icon } from "./icons";

// No-op subscription: we only need to know server vs client, nothing changes after.
const subscribe = () => () => {};

const OPTIONS = [
  { value: "light", label: "Light theme", icon: "sun" },
  { value: "dark", label: "Dark theme", icon: "moon" },
  { value: "system", label: "Match system theme", icon: "monitor" },
] as const;

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // False on the server and during hydration, true after. Avoids a hydration
  // mismatch (the server doesn't know the saved theme) without setState in an effect.
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (!mounted) return <span className="h-9 w-[108px]" aria-hidden="true" />;

  return (
    <div role="group" aria-label="Theme" className="glass inline-flex rounded-xl p-0.5">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={theme === o.value}
          aria-label={o.label}
          title={o.label}
          onClick={() => setTheme(o.value)}
          className={`flex h-8 w-9 items-center justify-center rounded-lg transition-colors duration-200 ${
            theme === o.value ? "bg-accent text-on-accent" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </div>
  );
}
