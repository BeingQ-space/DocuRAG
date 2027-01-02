// Where a passage is, for display. PDFs and images have pages; text and Markdown
// files have lines, web pages and Word files paragraphs (with a section under a
// heading). Older saved chats have only a page.
type Located = { page?: number | string; location?: string };

// "page 4", "line 12", or "“Setup”, line 12".
export function fullLocation(p: Located): string {
  return p.location || `page ${p.page ?? "unknown"}`;
}

// "p.4", "l.12", or "¶14", for small chips.
export function shortLocation(p: Located): string {
  const line = p.location?.match(/line (\d+)/);
  if (line) return `l.${line[1]}`;
  const paragraph = p.location?.match(/paragraph (\d+)/);
  return paragraph ? `\u00b6${paragraph[1]}` : `p.${p.page ?? "?"}`;
}
