"use client";

import { useEffect } from "react";
import { useChat } from "./chat-context";

// Applies the Appearance settings app-wide by tagging <html>; globals.css does the rest.
export function Appearance() {
  const { prefs } = useChat();

  useEffect(() => {
    document.documentElement.dataset.textSize = prefs.textSize;
    document.documentElement.dataset.motion = prefs.motion;
  }, [prefs.textSize, prefs.motion]);

  return null;
}
