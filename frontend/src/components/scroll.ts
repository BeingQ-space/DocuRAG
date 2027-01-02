// Scrolls an element into view inside its nearest scrolling area only.
// scrollIntoView also scrolls outer containers, including the app frame (which
// is meant never to scroll), pushing the header out of reach. This doesn't.

export type Block = "start" | "center" | "end" | "nearest";

function scroller(el: Element): HTMLElement | null {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const y = getComputedStyle(box).overflowY;
    if ((y === "auto" || y === "scroll") && box.scrollHeight > box.clientHeight) return box;
  }
  return null;
}

export function scrollWithin(el: Element | null | undefined, block: Block = "nearest", smooth = false) {
  if (!el) return;
  const box = scroller(el);
  if (!box) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const top = r.top - b.top + box.scrollTop; // the element's offset inside the scrolling area
  let to: number;
  if (block === "start") to = top - 12;
  else if (block === "end") to = top + r.height - box.clientHeight;
  else if (block === "center") to = top - (box.clientHeight - r.height) / 2;
  else if (r.top >= b.top && r.bottom <= b.bottom) return; // "nearest": already fully visible
  else to = r.top < b.top ? top - 12 : top + r.height - box.clientHeight + 12;
  box.scrollTo({ top: Math.max(0, to), behavior: smooth ? "smooth" : "auto" });
}

// Whether the scrolling area around el is at (or near) its end, so following
// new text doesn't fight a reader who has scrolled up to look at something.
export function nearBottom(el: Element | null | undefined, slack = 80): boolean {
  if (!el) return true;
  const box = scroller(el);
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight <= slack;
}
