"use client";

// Settings > Answers: your own instructions to the model, added to DocuRAG's or
// replacing them (Sourced single-pass answers; elsewhere they're added).
import { num } from "./locale";
import { useState } from "react";
import { API_URL, useChat } from "./chat-context";
import { Segmented } from "./ui-controls";

const MAX = 4000;
type Mode = "off" | "add" | "replace";

export function InstructionsSetting() {
  const { prefs, setPref } = useChat();
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const mode = prefs.instructionsMode as Mode;
  const text = prefs.instructionsText;
  const mentionsCitations = /\[(n|\d+)\]|cit(e|ation)/i.test(text);

  async function startFromDocuRAG() {
    setLoading(true);
    setNote(null);
    try {
      const res = await fetch(`${API_URL}/instructions/default`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setPref("instructionsText", String(data.sourced).slice(0, MAX));
    } catch {
      setNote("Couldn't get DocuRAG's instructions; is the API running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div>
        <p className="text-sm font-semibold">Your instructions</p>
        <p className="text-xs text-muted-foreground">Tell the model how to answer: tone, length, language, or audience.</p>
      </div>
      <Segmented
        label="Your instructions"
        value={mode}
        onChange={(v) => setPref("instructionsMode", v as Mode)}
        options={[
          { value: "off", label: "DocuRAG's only" },
          { value: "add", label: "Add mine" },
          { value: "replace", label: "Replace with mine" },
        ]}
      />
      {mode !== "off" && (
        <>
          <textarea
            value={text}
            onChange={(e) => setPref("instructionsText", e.target.value.slice(0, MAX))}
            rows={mode === "replace" ? 8 : 4}
            maxLength={MAX}
            aria-label="Your instructions to the model"
            placeholder={mode === "add" ? "For example: Answer in plain language for patients, in three sentences or fewer." : "Write the instructions Sourced answers should follow, or start from DocuRAG's."}
            className="well w-full resize-y rounded-xl px-3 py-2.5 text-sm leading-relaxed"
          />
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="tabular-nums text-muted-foreground">
              {num(text.length)} / {num(MAX)}
            </span>
            {mode === "replace" && (
              <button type="button" onClick={() => void startFromDocuRAG()} disabled={loading} className="font-semibold text-accent disabled:opacity-50">
                {loading ? "Getting them..." : "Start from DocuRAG's"}
              </button>
            )}
            {text && (
              <button type="button" onClick={() => setPref("instructionsText", "")} className="font-semibold text-muted-foreground hover:text-foreground">
                Clear
              </button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {mode === "add"
              ? "Added to DocuRAG's instructions for every answer: Sourced, Freeform, and agentic. Routing and follow-up rewriting keep DocuRAG's own."
              : "Replaces DocuRAG's instructions for Sourced answers (single-pass). Freeform and agentic answers get yours added instead, since they need their own rules. Routing and follow-up rewriting keep DocuRAG's own."}{" "}
            They&rsquo;re saved in this browser and sent with each question, so a cloud model sees them too; the Network view shows them as sent.
          </p>
          {mode === "replace" && text.trim() && !mentionsCitations && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Your instructions don&rsquo;t ask for citations. DocuRAG links answers to their sources by numbers like [1], and the citation check relies on them; without that, answers come back uncited.
            </p>
          )}
          {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
        </>
      )}
    </div>
  );
}
