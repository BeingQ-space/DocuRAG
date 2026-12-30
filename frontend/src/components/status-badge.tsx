"use client";

import { useEffect, useState } from "react";
import { API_URL, useChat } from "./chat-context";

type Health = "checking" | "online" | "no-index" | "offline";

const DOT: Record<Health, string> = {
  checking: "bg-muted-foreground",
  online: "bg-accent",
  "no-index": "bg-amber-500",
  offline: "bg-red-500",
};

// Checks the API's /health every 15 seconds and shows the selected model.
export function StatusBadge() {
  const { selection } = useChat();
  const [health, setHealth] = useState<Health>("checking");

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const res = await fetch(`${API_URL}/health`);
        const data = await res.json();
        if (!cancelled) setHealth(data.index_ready ? "online" : "no-index");
      } catch {
        if (!cancelled) setHealth("offline");
      }
    }
    void check();
    const timer = setInterval(check, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const label = {
    checking: "Checking API...",
    online: selection ? selection.model : "Online",
    "no-index": "No documents indexed",
    offline: "API offline",
  }[health];

  return (
    <span role="status" className="glass flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[health]}`} />
      {label}
    </span>
  );
}
