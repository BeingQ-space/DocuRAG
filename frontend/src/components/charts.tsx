// Small SVG charts for Insights. No chart library: each draws from plain numbers,
// describes itself for screen readers, and has a legend with the real values.

// Sage and slate from the theme, then muted earth tones that read in light and dark.
const PALETTE = ["var(--accent)", "var(--slate)", "#B79F5F", "#B9817F", "#5E9C98", "#8A9A5B", "#A27D5E", "#7D8BA3"];

export type Part = { label: string; value: number };

function pct(value: number, total: number): string {
  return total ? `${Math.round((value / total) * 100)}%` : "0%";
}

function describe(label: string, parts: Part[]): string {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return `${label}: ${parts.map((p) => `${p.label} ${p.value} (${pct(p.value, total)})`).join(", ")}`;
}

function Legend({ parts }: { parts: Part[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <ul className="flex min-w-0 flex-col gap-1 text-xs">
      {parts.map((p, i) => (
        <li key={p.label} className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 flex-shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
          <span className="truncate" title={p.label}>
            {p.label}
          </span>
          <span className="ml-auto pl-2 tabular-nums text-muted-foreground">
            {p.value.toLocaleString()} ({pct(p.value, total)})
          </span>
        </li>
      ))}
    </ul>
  );
}

// A ring split into parts, with the total (or a label) in the middle.
export function Donut({ label, parts, center }: { label: string; parts: Part[]; center?: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const r = 36;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-4">
      <svg viewBox="0 0 96 96" width="96" height="96" role="img" aria-label={describe(label, parts)}>
        <circle cx="48" cy="48" r={r} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="14" />
        {total > 0 &&
          parts.map((p, i) => {
            const len = (p.value / total) * c;
            const el = (
              <circle
                key={p.label}
                cx="48"
                cy="48"
                r={r}
                fill="none"
                stroke={PALETTE[i % PALETTE.length]}
                strokeWidth="14"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 48 48)"
              />
            );
            offset += len;
            return el;
          })}
        <text x="48" y="52" textAnchor="middle" className="fill-current text-[13px] font-bold">
          {center ?? total.toLocaleString()}
        </text>
      </svg>
      <Legend parts={parts} />
    </div>
  );
}

// Labeled horizontal bars, longest first.
export function BarList({ label, items, format = (v) => v.toLocaleString() }: { label: string; items: Part[]; format?: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="flex flex-col gap-2 text-xs" aria-label={label}>
      {items.map((it) => (
        <li key={it.label} className="grid grid-cols-[minmax(0,10rem)_1fr_3.5rem] items-center gap-2">
          <span className="truncate" title={it.label}>
            {it.label}
          </span>
          <span className="h-2 rounded-full bg-muted-foreground/10">
            <span className="block h-2 rounded-full bg-accent" style={{ width: `${(it.value / max) * 100}%` }} />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{format(it.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// A line of recent values (0-100), with the latest one called out.
export function Sparkline({ label, values }: { label: string; values: number[] }) {
  const w = 240;
  const h = 40;
  const pts = values.map((v, i) => [values.length > 1 ? (i / (values.length - 1)) * w : w, h - (Math.min(100, Math.max(0, v)) / 100) * h]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = values.at(-1);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums font-semibold">{last === undefined ? "–" : `${last.toFixed(0)}%`}</span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        className="h-10 w-full"
        role="img"
        aria-label={`${label} over the last ${values.length} readings: now ${last?.toFixed(0) ?? "unknown"}%, highest ${Math.max(0, ...values).toFixed(0)}%`}
      >
        <line x1="0" x2={w} y1={h} y2={h} stroke="currentColor" strokeOpacity="0.15" />
        {pts.length > 1 && (
          <>
            <polygon points={`0,${h} ${line} ${w},${h}`} fill="var(--accent)" fillOpacity="0.15" />
            <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </>
        )}
      </svg>
    </div>
  );
}

// One column per item (e.g. per day), labeled underneath.
export function Columns({ label, items }: { label: string; items: (Part & { title?: string })[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div role="img" aria-label={describe(label, items)} className="flex h-32 items-end gap-1">
      {items.map((it) => (
        <div key={it.label + (it.title ?? "")} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${it.title ?? it.label}: ${it.value}`}>
          <span className="text-[10px] tabular-nums text-muted-foreground">{it.value || ""}</span>
          <span className="w-full rounded-t-md bg-accent" style={{ height: `${(it.value / max) * 80}%`, minHeight: it.value ? 3 : 0 }} />
          <span className="text-[10px] text-muted-foreground">{it.label}</span>
        </div>
      ))}
    </div>
  );
}

// One bar split into two or three parts, with a legend: "Sourced 80% / Freeform 20%".
export function SplitBar({ label, parts }: { label: string; parts: Part[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div role="img" aria-label={describe(label, parts)} className="flex h-2.5 overflow-hidden rounded-full bg-muted-foreground/10">
        {total > 0 &&
          parts.map((p, i) => (
            <span key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: PALETTE[i % PALETTE.length] }} />
          ))}
      </div>
      <div className="flex flex-wrap gap-x-3 text-xs">
        {parts.map((p, i) => (
          <span key={p.label} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            {p.label} <span className="tabular-nums text-muted-foreground">{p.value.toLocaleString()} ({pct(p.value, total)})</span>
          </span>
        ))}
      </div>
    </div>
  );
}
