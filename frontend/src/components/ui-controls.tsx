"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useChat } from "./chat-context";
import { Icon } from "./icons";
import { scrollWithin } from "./scroll";

// A sliding on/off switch with its label and a short explanation.
export function SwitchRow({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  hint: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm text-muted-foreground">
          {label}
        </label>
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
            checked ? "bg-accent" : "bg-muted-foreground/30"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 motion-reduce:transition-none ${
              checked ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </div>
  );
}

// A row of mutually exclusive options, styled like the Chat | Terminal switch was.
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="well inline-flex w-fit flex-wrap rounded-xl p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3 py-1.5 text-sm transition-colors duration-200 motion-reduce:transition-none ${
            value === o.value ? "bg-accent font-bold text-on-accent" : "font-semibold text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// A card with a distinctive header (icon, title, optional count and actions) that
// collapses and expands; collapsed cards are remembered across visits. Hidden
// content is inert, so keyboard focus can't land in a collapsed card.
// Whether motion should be reduced: the app's setting or the system's.
export function reducedMotion() {
  return document.documentElement.dataset.motion === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Marks an element the user was just taken to: a brief ring (a steady outline under reduced motion).
export function flash(el: Element | null) {
  if (!el) return;
  el.classList.remove("arrival");
  void (el as HTMLElement).offsetWidth; // restart the animation if it's already running
  el.classList.add("arrival");
  setTimeout(() => el.classList.remove("arrival"), 1700);
}

// Links to a card on the same page change the URL without a hashchange event
// (Next.js uses pushState), so they also announce the card they point to.
const SECTION_EVENT = "docurag:open-section";
export function announceSection(id: string) {
  window.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: id }));
}

export function Panel({
  id,
  title,
  subtitle,
  icon,
  count,
  actions,
  children,
}: {
  id: string;
  title: string;
  subtitle?: ReactNode;
  icon: string;
  count?: number | string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { prefs, setPref, openSection } = useChat();
  const collapsed = prefs.collapsedSections.includes(id);
  const sectionRef = useRef<HTMLElement>(null);
  const openRef = useRef(openSection);
  useEffect(() => {
    openRef.current = openSection;
  });

  // A link to this card (…#section-<id>) opens it if it's collapsed, then scrolls to it.
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined;
    const arrive = () => {
      if (window.location.hash !== `#section-${id}`) return;
      later = setTimeout(() => {
        openRef.current(id);
        later = setTimeout(() => {
            scrollWithin(sectionRef.current, "start", !reducedMotion());
            flash(sectionRef.current);
          }, 320); // after the open animation
      }, 60);
    };
    const announced = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) {
        clearTimeout(later);
        later = setTimeout(() => {
          openRef.current(id);
          later = setTimeout(() => {
            scrollWithin(sectionRef.current, "start", !reducedMotion());
            flash(sectionRef.current);
          }, 320);
        }, 60);
      }
    };
    arrive();
    window.addEventListener("hashchange", arrive);
    window.addEventListener(SECTION_EVENT, announced);
    return () => {
      window.removeEventListener("hashchange", arrive);
      window.removeEventListener(SECTION_EVENT, announced);
      clearTimeout(later);
    };
  }, [id]); // only on arrival and hash changes, so collapsing it afterwards sticks
  const bodyId = `panel-body-${id}`;
  const toggle = () =>
    setPref("collapsedSections", collapsed ? prefs.collapsedSections.filter((x) => x !== id) : [...prefs.collapsedSections, id]);

  return (
    <section ref={sectionRef} id={`section-${id}`} className="glass scroll-mt-6 rounded-2xl">
      <header className="flex items-center gap-3 px-5 py-4">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
          <Icon name={icon} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-base font-bold">
            {title}
            {count !== undefined && (
              <span className="rounded-full bg-muted-foreground/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                {count}
              </span>
            )}
          </h3>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && !collapsed && <div className="flex flex-shrink-0 items-center gap-1">{actions}</div>}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${title}`}
          title={collapsed ? "Expand" : "Collapse"}
          className="flex-shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted-foreground/10 hover:text-foreground"
        >
          <span className={`block transition-transform duration-300 motion-reduce:transition-none ${collapsed ? "-rotate-90" : ""}`}>
            <Icon name="chevron" />
          </span>
        </button>
      </header>
      <div
        id={bodyId}
        className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]"}`}
      >
        <div className="min-h-0 overflow-hidden" inert={collapsed}>
          <div className="flex flex-col gap-4 px-5 pb-5">{children}</div>
        </div>
      </div>
    </section>
  );
}

// An icon button that opens a small panel (filters, sorting). A dot marks it
// as active; Esc or a click outside closes it.
// A two-step button ("Click again to delete") goes back to normal when you click
// anywhere else or press Escape. The armed button marks itself with data-armed,
// so the second click on it still goes through.
export function useDisarm(armed: boolean, disarm: () => void) {
  const latest = useRef(disarm);
  useEffect(() => {
    latest.current = disarm;
  });
  useEffect(() => {
    if (!armed) return;
    const onDown = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest("[data-armed]"))) latest.current();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && latest.current();
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [armed]);
}

export function Popover({
  icon,
  label,
  active = false,
  wide = false,
  children,
}: {
  icon: string;
  label: string;
  active?: boolean;
  wide?: boolean; // spans the nearest positioned container (a narrow sidebar), instead of hanging off the icon
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  // Esc closes it from anywhere: a click inside (like "Clear filter") can remove the
  // focused button, which would otherwise leave focus outside and Esc unheard.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className={wide ? "" : "relative"}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className={`relative rounded-lg p-1.5 transition-colors hover:bg-muted-foreground/10 ${active ? "text-accent" : "text-muted-foreground hover:text-foreground"}`}
      >
        <Icon name={icon} />
        {active && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close" tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div id={id} role="dialog" aria-label={label} className={`glass-menu absolute z-20 mt-2 rounded-xl p-3 text-sm ${wide ? "inset-x-0 top-full" : "right-0 w-64"}`}>
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}

// A short label on hover or keyboard focus. `show` keeps it visible (e.g. "Copied").
export function Tooltip({ label, children, show = false, hidden = false }: { label: string; children: ReactNode; show?: boolean; hidden?: boolean }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute right-0 top-full z-30 mt-1.5 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-lg transition-opacity duration-150 motion-reduce:transition-none ${
          hidden ? "opacity-0" : show ? "opacity-100" : "opacity-0 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100"
        }`}
      >
        {label}
      </span>
    </span>
  );
}

// Long content clamped to `max` pixels with a soft fade, and a Show more / Show
// less button. Short content is untouched (no button). Measured with a
// ResizeObserver, so it stays right as text wraps or fonts load.
export function Collapsible({ max, children }: { max: number; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setOverflows(el.scrollHeight > max + 40)); // a few lines of slack
    ro.observe(el);
    return () => ro.disconnect();
  }, [max]);
  const clamped = overflows && !open;
  const fade = "linear-gradient(to bottom, black 70%, transparent)";
  return (
    <div>
      <div style={clamped ? { maxHeight: max, overflow: "hidden", maskImage: fade, WebkitMaskImage: fade } : undefined}>
        <div ref={inner}>{children}</div>
      </div>
      {overflows && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-muted-foreground/10 px-2.5 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground"
        >
          {open ? "Show less" : "Show more"}
          <span className={`transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
            <Icon name="chevron" size={12} />
          </span>
        </button>
      )}
    </div>
  );
}
