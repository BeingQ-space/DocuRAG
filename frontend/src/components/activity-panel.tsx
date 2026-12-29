"use client";

import { useState } from "react";

const TABS = ["Trace", "Citations", "Backend", "Controls"] as const;
type Tab = (typeof TABS)[number];

export function ActivityPanel() {
  const [tab, setTab] = useState<Tab>("Trace");

  return (
    <aside aria-label="Agent activity" className="flex flex-col gap-5 p-5 max-[680px]:hidden">
      <div className="flex items-start justify-between gap-2">
        <div role="tablist" aria-label="Activity view" className="flex flex-wrap gap-3">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`border-b-2 pb-1.5 text-sm ${
                tab === t ? "border-accent font-bold text-accent" : "border-transparent font-semibold text-muted-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Collapse panel"
          className="glass flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {tab === "Trace" && <TraceTab />}
      {tab === "Citations" && <CitationsTab />}
      {tab === "Backend" && <BackendTab />}
      {tab === "Controls" && <ControlsTab />}
    </aside>
  );
}

function TraceTab() {
  const steps = [
    'Searched for "HIPAA breach notification deadline"',
    "Reviewed 5 retrieved passages",
    "Answered with 2 citations",
  ];
  return (
    <ol className="flex flex-col gap-3.5 text-sm">
      {steps.map((s, i) => (
        <li key={s} className="flex gap-2.5">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[0.7rem] font-bold text-white dark:text-[#0B1220]">
            {i + 1}
          </span>
          {s}
        </li>
      ))}
    </ol>
  );
}

function CitationsTab() {
  const citations = ["[1] HIPAA Basics, p.12", "[2] Privacy Rule Summary, p.4"];
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {citations.map((c) => (
        <li key={c} className="glass rounded-lg px-3 py-2">
          {c}
        </li>
      ))}
    </ul>
  );
}

function BackendTab() {
  // Placeholder numbers for now. Real values arrive once the API is wired up.
  const rows: [string, string][] = [
    ["Model", "GPT-4o"],
    ["Mode", "Agentic"],
    ["Latency", "1.2s"],
    ["Tokens", "342 in / 128 out"],
  ];
  return (
    <div className="flex flex-col gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between">
          <span className="text-muted-foreground">{k}</span>
          <span className="font-semibold">{v}</span>
        </div>
      ))}
    </div>
  );
}

function ControlsTab() {
  // Not wired to the backend yet, UI only.
  const [temperature, setTemperature] = useState(0.3);
  const [passages, setPassages] = useState(5);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Temperature</span>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={1}
            step={0.1}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
            className="flex-1"
          />
          <input
            type="number"
            min={0}
            max={1}
            step={0.1}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
            aria-label="Temperature, exact value"
            className="glass w-16 rounded-lg px-2 py-1 text-right"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Passages per search</span>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={passages}
            onChange={(e) => setPassages(Number(e.target.value))}
            className="flex-1"
          />
          <input
            type="number"
            min={1}
            max={10}
            step={1}
            value={passages}
            onChange={(e) => setPassages(Number(e.target.value))}
            aria-label="Passages per search, exact value"
            className="glass w-16 rounded-lg px-2 py-1 text-right"
          />
        </div>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-muted-foreground">Response style</span>
        <select className="glass w-full rounded-lg px-3 py-2">
          <option>Concise</option>
          <option>Detailed</option>
        </select>
      </label>
    </div>
  );
}
