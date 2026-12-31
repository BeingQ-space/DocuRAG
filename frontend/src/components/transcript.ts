import { PROVIDER_LABEL, memorySwitches, modeSwitches, modelLabel, modelSwitches, type AnswerMeta, type Message } from "./chat-context";

export type TranscriptFormat = "markdown" | "plain";

// Model (as reported by the provider), provider, tokens, load time, and speed.
function metaText(meta: AnswerMeta): string {
  const parts = [
    meta.reportedModel ?? `${meta.model} (requested)`,
    PROVIDER_LABEL[meta.provider] ?? meta.provider,
  ];
  if (meta.inputTokens !== null || meta.outputTokens !== null) {
    parts.push(
      `${(meta.inputTokens ?? 0).toLocaleString()} in / ${(meta.outputTokens ?? 0).toLocaleString()} out tokens`
    );
  }
  if (meta.loadSeconds !== null && meta.loadSeconds >= 0.5) parts.push(`loaded in ${meta.loadSeconds}s`);
  if (meta.route === "chat") parts.push("no search");
  if (meta.freeform) parts.push("freeform, not from your files");
  parts.push(`${(meta.latencyMs / 1000).toFixed(1)}s`);
  return parts.join(" · ");
}

// Removes common Markdown markers for the plain-text version. Citation
// markers like [1] are kept; links become "text (url)".
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9]*\n?/g, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,;:!?]|$)/gm, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)");
}

// The whole visible conversation (the versions currently shown), with model
// switches, per-answer details, sources, and errors.
export function buildTranscript(title: string, messages: Message[], format: TranscriptFormat): string {
  const md = format === "markdown";
  const text = (s: string) => (md ? s : stripMarkdown(s));
  const switches = modelSwitches(messages);
  const memoryChanges = memorySwitches(messages);
  const modeChanges = modeSwitches(messages);
  const lines: string[] = [md ? `# ${title}` : title, "Exported from DocuRAG"]; // no date or time, by design
  let seenQuestion = false;

  messages.forEach((m, i) => {
    const sw = switches.get(i);
    if (m.role === "user") {
      if (md && seenQuestion) lines.push("", "---");
      seenQuestion = true;
    }
    if (sw) {
      const label = `Switched to ${modelLabel(sw)} (${PROVIDER_LABEL[sw.provider] ?? sw.provider})`;
      lines.push("", md ? `*${label}*` : `--- ${label} ---`);
    }
    if (modeChanges.has(i)) {
      const label = modeChanges.get(i)
        ? "Switched to Freeform: answers come from the model's own knowledge, not your files"
        : "Switched to Sourced: answers come only from your files, with citations";
      lines.push("", md ? `*${label}*` : `--- ${label} ---`);
    }
    if (memoryChanges.has(i)) {
      const label = `Conversation memory turned ${memoryChanges.get(i) ? "on" : "off"}`;
      lines.push("", md ? `*${label}*` : `--- ${label} ---`);
    }
    if (m.role === "user") {
      const version = m.versions > 1 ? ` (version ${m.version} of ${m.versions})` : "";
      lines.push("", md ? `**You**${version}:` : `You${version}:`, text(m.content));
    } else if (m.role === "error") {
      lines.push("", md ? `**Error:** ${m.content}` : `Error: ${m.content}`);
    } else {
      lines.push("", md ? `**DocuRAG** · ${metaText(m.meta)}` : `DocuRAG (${metaText(m.meta)}):`, text(m.content));
      for (const c of (m.citationCheck ?? []).filter((x) => !x.supported)) {
        const note = `Citation check: ${c.indexes.map((n) => `[${n}]`).join("")} may not support "${c.sentence}" (${c.found} of ${c.total} key words found).`;
        lines.push("", md ? `*${note}*` : note);
      }
      const uncited = m.uncited ?? [];
      if (uncited.length > 0) {
        const head = `Citation check: ${uncited.length === 1 ? "1 statement has" : `${uncited.length} statements have`} no citation and may not come from your documents:`;
        lines.push("", md ? `*${head}*` : head);
        for (const u of uncited) lines.push(md ? `- "${u}"` : `  "${u}"`);
      }
      if (m.unknownCitations.length > 0) {
        const note = `Note: cites ${m.unknownCitations.map((n) => `[${n}]`).join(", ")}, not among the retrieved passages.`;
        lines.push("", md ? `*${note}*` : note);
      }
      if (m.citations.length > 0) {
        lines.push("", "Sources:");
        for (const c of m.citations) lines.push(md ? `- [${c.index}] ${c.label}` : `[${c.index}] ${c.label}`);
      }
    }
  });

  return `${lines.join("\n")}\n`;
}
