// Where a passage is, for display. PDFs and images have pages; text and Markdown
// files have lines (and, in Markdown, a section). Older saved chats have only a page.
type Located = { page?: number | string; location?: string };

// "page 4", "line 12", or "“Setup”, line 12".
export function fullLocation(p: Located): string {
  return p.location || `page ${p.page ?? "unknown"}`;
}

// "p.4" or "l.12", for small chips.
export function shortLocation(p: Located): string {
  const line = p.location?.match(/line (\d+)/);
  return line ? `l.${line[1]}` : `p.${p.page ?? "?"}`;
}
