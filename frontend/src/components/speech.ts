// Read aloud: answers spoken with the voices this computer already has. Only
// voices that run on the device are offered (on a Mac, all of Apple's), so no
// text is sent anywhere to be spoken. Speech is queued sentence by sentence,
// which keeps long answers from being cut off and lets the button show progress.
import { useSyncExternalStore } from "react";

export type SpeechState = { id: string | null; part: number; parts: number };
const IDLE: SpeechState = { id: null, part: 0, parts: 0 };
let state: SpeechState = IDLE;
const listeners = new Set<() => void>();
const publish = (next: SpeechState) => {
  state = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

// What is worth hearing in an answer: no citation numbers, link addresses, or
// Markdown symbols; code is skipped; list items and table cells become pauses.
export function speechParts(markdown: string, max = 220): string[] {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " (code left out) ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s*\[\d+\](?!\()/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, "")
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, "")
    .replace(/\|/g, ", ")
    .replace(/(\*\*|__|\*|_|~~)/g, "");
  const sentences = plain
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?;:])\s+/))
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
  const parts: string[] = [];
  for (const s of sentences) {
    const last = parts[parts.length - 1];
    if (last && last.length + s.length + 1 <= max && last.length < 60) parts[parts.length - 1] = `${last} ${s}`;
    else parts.push(s);
  }
  return parts;
}

let voicesCache: SpeechSynthesisVoice[] = [];
const NO_VOICES: SpeechSynthesisVoice[] = [];
function readVoices() {
  if (!canSpeak()) return NO_VOICES;
  const local = window.speechSynthesis.getVoices().filter((v) => v.localService);
  if (local.length !== voicesCache.length || local.some((v, i) => v.voiceURI !== voicesCache[i]?.voiceURI)) voicesCache = local;
  return voicesCache;
}
// On-device voices, updated when the browser finishes loading them.
export function useVoices(): SpeechSynthesisVoice[] {
  return useSyncExternalStore(
    (l) => {
      if (!canSpeak()) return () => {};
      window.speechSynthesis.addEventListener("voiceschanged", l);
      return () => window.speechSynthesis.removeEventListener("voiceschanged", l);
    },
    readVoices,
    () => NO_VOICES
  );
}

export function useSpeech(): SpeechState {
  return useSyncExternalStore(subscribe, () => state, () => IDLE);
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
  publish(IDLE);
}

// Speaks a text (one answer at a time: starting another stops the first).
export function speak(id: string, markdown: string, options: { voice?: string | null; rate?: number } = {}) {
  if (!canSpeak()) return;
  const parts = speechParts(markdown);
  window.speechSynthesis.cancel();
  if (parts.length === 0) return publish(IDLE);
  const voice = options.voice ? readVoices().find((v) => v.voiceURI === options.voice) : undefined;
  publish({ id, part: 0, parts: parts.length });
  parts.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    u.rate = options.rate ?? 1;
    u.onstart = () => state.id === id && publish({ id, part: i, parts: parts.length });
    u.onend = () => state.id === id && i === parts.length - 1 && publish(IDLE);
    u.onerror = () => state.id === id && publish(IDLE);
    window.speechSynthesis.speak(u);
  });
}
