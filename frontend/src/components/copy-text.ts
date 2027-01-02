// What the copy buttons put on the clipboard: an answer (as Settings > Answers
// says) and a Trace (as Markdown). Numbers, durations, and any dates follow
// Settings > Date & time; dates appear only when "Times in copies" is on.
import { PROVIDER_LABEL, type AnswerMeta, type AskResult, type ChatScope, type Citation, type Settings } from "./chat-context";
import { uncitedStatements } from "./citation-check";
import { copyWhen } from "./dates";
import { duration, num } from "./locale";
import { fullLocation } from "./location";

const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

// "qwen3.5:9b (Ollama, local), as reported by the provider"
function modelText(meta: AnswerMeta): string {
  const provider = meta.provider === "ollama" ? "Ollama, local" : (PROVIDER_LABEL[meta.provider] ?? meta.provider);
  return meta.reportedModel
    ? `${meta.reportedModel} (${provider}), as reported by the provider`
    : `${meta.model} (${provider}), as requested (the provider didn't report a name)`;
}

// "Sourced, asked within README.md" / "Sourced, all documents" / "Freeform: ..."
function modeText(meta: AnswerMeta, within: ChatScope | null | undefined, mode?: string): string {
  if (meta.freeform || mode === "freeform") return "Freeform: the model's own knowledge, not your files";
  const how = mode === "agentic" ? "Sourced, agentic" : mode === "single_pass" ? "Sourced, single-pass" : "Sourced";
  if (!within) return `${how}, all documents`;
  const names = within.documents.join(", ");
  return within.collection
    ? `${how}, asked within ${within.collection} (${names})`
    : `${how}, asked within ${plural(within.documents.length, "document")}: ${names}`;
}

export type AnswerCopy = {
  content: string;
  citations: Citation[];
  meta: AnswerMeta;
  within?: ChatScope | null;
  uncited?: string[];
  at?: number; // when it was answered
};

// A question, with when it was asked if "Times in copies and exports" is on.
export function questionCopy(content: string, at: number | undefined, prefs: Settings): string {
  const when = copyWhen(at, prefs);
  return when ? `${content}\n\nAsked: ${when}.` : content;
}

// The answer, then (by the setting) its sources, then its details. When
// "Times in copies and exports" is on, every choice carries when it was answered.
export function answerCopy(a: AnswerCopy, prefs: Settings): string {
  const answered = copyWhen(a.at, prefs);
  if (prefs.copyAnswer === "answer") return answered ? `${a.content}\n\nAnswered: ${answered}.` : a.content;
  const parts = [a.content];
  if (a.citations.length > 0) parts.push(a.citations.map((c) => `[${c.index}] ${c.label}`).join("\n"));
  if (prefs.copyAnswer === "details") {
    const lines = [`Model: ${modelText(a.meta)}.`];
    if (a.meta.inputTokens !== null || a.meta.outputTokens !== null) {
      lines.push(`Tokens: ${num(a.meta.inputTokens ?? 0)} in, ${num(a.meta.outputTokens ?? 0)} out.`);
    }
    lines.push(`Time: ${duration(a.meta.latencyMs)}.`);
    lines.push(`${modeText(a.meta, a.within)}.`);
    if ((a.uncited?.length ?? 0) > 0) lines.push(`Citation check: ${plural(a.uncited!.length, "statement has", "statements have")} no citation.`);
    if (answered) lines.push(`Answered: ${answered}.`);
    parts.push(lines.join("\n"));
  } else if (answered) {
    parts.push(`Answered: ${answered}.`);
  }
  return parts.join("\n\n");
}

// The Trace of one answer, as Markdown.
export function traceCopy(r: AskResult, prefs: Settings): string {
  const t = r.timings ?? {};
  const files = new Set(r.passages.map((p) => p.source)).size;
  const head = [
    `## Trace: "${r.question}"`,
    `- ${modeText(r.meta, r.within, r.mode)}`,
    `- Model: ${modelText(r.meta)}`,
    `- Total ${duration(r.meta.latencyMs)}.${r.historyTurns > 0 ? ` Memory: ${plural(r.historyTurns, "earlier turn")}.` : ""}`,
  ];
  const when = copyWhen(r.askedAt, prefs);
  if (when) head.push(`- Asked: ${when}`);

  const steps: string[] = [];
  const took = (ms?: number | null) => (ms == null ? "" : `, ${duration(ms)}`);
  if (r.meta.route) {
    steps.push(`Route${took(t.route_ms)}: ${r.meta.route === "chat" ? "no search needed" : "search your files"}${r.plannerReply ? ` (${r.plannerReply})` : ""}`);
  }
  if (r.searchQuery) steps.push(`Rewrite${took(t.rewrite_ms)}: "${r.searchQuery}"`);
  if (r.mode === "agentic") {
    let n = 0;
    for (const s of r.trace) {
      if (s.type === "tool_call") steps.push(`Search ${++n}${took(s.ms)}: "${s.query ?? ""}", ${plural(s.results ?? 0, "passage")}${s.new != null ? `, ${num(s.new)} new` : ""}`);
      else if (s.type === "max_iterations_reached") steps.push("Stopped at the step limit: the answer shows the latest passages, unverified");
    }
  }
  if (r.passages.length > 0) {
    const hybrid = r.passages.some((p) => p.found_by != null);
    const reranked = r.passages.some((p) => p.rerank_score != null);
    const how = `by ${hybrid ? "meaning and keywords" : "meaning"}${reranked ? ", reranked" : ""}`;
    const list = r.passages.map((p) => {
      const facts = [
        `[${p.index}] ${p.source}, ${fullLocation(p)}`,
        p.distance != null ? `distance ${p.distance.toFixed(2)}` : null,
        p.rerank_score != null ? `reranker score ${p.rerank_score.toFixed(2)}` : null,
        p.found_by ? `found by ${p.found_by}` : null,
        p.ocr ? "read with OCR" : null,
      ].filter(Boolean);
      return `   - ${facts.join(", ")}${r.cited.includes(p.index) ? " (cited)" : ""}`;
    });
    steps.push(`${r.mode === "agentic" ? "All passages" : `Search${took(t.retrieve_ms)}`}: ${how}. ${plural(r.passages.length, "passage")} from ${plural(files, "file")}:\n${list.join("\n")}`);
  }
  const tokens = r.meta.inputTokens !== null || r.meta.outputTokens !== null
    ? `: ${num(r.meta.inputTokens ?? 0)} tokens in, ${num(r.meta.outputTokens ?? 0)} out`
    : "";
  const final = r.trace.find((s) => s.type === "final_answer");
  steps.push(`Answer${took(t.generate_ms ?? final?.ms ?? null)}${tokens}`);
  if (r.mode !== "freeform") {
    const weak = r.citationCheck.filter((c) => !c.supported).length;
    const uncited = uncitedStatements(r.answer, r.passages).length;
    const facts = [
      r.citationCheck.length === 0 ? "nothing cited to check" : weak ? `${weak} of ${r.citationCheck.length} cited sentences may not be supported` : `all ${r.citationCheck.length} cited sentences supported`,
      uncited ? `${plural(uncited, "statement")} uncited` : null,
      r.passages.length ? `${num(r.cited.length)} of ${plural(r.passages.length, "passage")} cited` : null,
    ].filter(Boolean);
    steps.push(`Citation check: ${facts.join("; ")}`);
  }

  const out = [...head, "", ...steps.map((s, i) => `${i + 1}. ${s}`)];
  if ((r.notes ?? []).length > 0) out.push("", "Corrected along the way:", ...r.notes!.map((n) => `- ${n}`));
  return `${out.join("\n")}\n`;
}
