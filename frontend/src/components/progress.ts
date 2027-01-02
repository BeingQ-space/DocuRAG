// Live progress while an answer is being made: the stages the API streams
// (/ask/stream) and how each is described, shared by the chat, the Terminal
// view, and the Trace tab so they always use the same words.

export type ProgressStep = {
  stage: string; // wake, route, reply, rewrite, search, rerank, decide, write
  state: "running" | "done";
  startedAt: number; // performance.now() when it started, for the elapsed time
  ms?: number; // how long it took, once done
  detail: Record<string, unknown>;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// What a step is doing (running) or did (done), in DocuRAG's own words.
export function stepLabel(s: ProgressStep, model: string): string {
  const d = s.detail;
  const name = (d.model as string) || model;
  const done = s.state === "done";
  switch (s.stage) {
    case "wake":
      return done ? `Woke up ${name}` : `Waking up ${name}`;
    case "route":
      return done ? (d.route === "chat" ? "Small talk: no search needed" : "Reading done: it needs your files") : "Reading your question";
    case "reply":
      return done ? "Replied" : "Replying";
    case "reroute":
      return done ? "That reply stated facts, so searching your files instead" : "Checking the reply for facts it would need your files for";
    case "rewrite":
      return done ? `Folded in the conversation: "${String(d.query ?? "")}"` : "Folding in the conversation";
    case "search": {
      const within = Number(d.within ?? 0); // this chat asks within chosen documents only
      return done
        ? `Found ${plural(Number(d.passages ?? 0), "passage")} in ${plural(Number(d.files ?? 0), "file")}`
        : `Searching ${within ? plural(within, "chosen document") : "your files"} by meaning${d.hybrid ? " and keywords" : ""}${d.step ? `: "${String(d.query ?? "")}"` : ""}`;
    }
    case "rerank":
      return done ? "Reranked them" : `Reranking ${plural(Number(d.candidates ?? 0), "passage")}`;
    case "decide":
      return done ? "Decided the next step" : "Deciding what to look up";
    case "write":
      return done ? "Written" : d.freeform ? "Answering from the model's own knowledge" : `Writing the answer with ${name}`;
    default:
      return s.stage;
  }
}

// Folds one streamed event into the list of steps.
export function applyStage(steps: ProgressStep[], e: { stage: string; state: string; ms?: number; [k: string]: unknown }, now: number): ProgressStep[] {
  const { stage, state, ms, ...detail } = e;
  delete (detail as Record<string, unknown>).type;
  if (state === "start") return [...steps, { stage, state: "running", startedAt: now, detail }];
  const i = steps.map((s) => s.stage === stage && s.state === "running").lastIndexOf(true);
  if (i < 0) return steps;
  const next = [...steps];
  next[i] = { ...next[i], state: "done", ms: typeof ms === "number" ? ms : undefined, detail: { ...next[i].detail, ...detail } };
  return next;
}

// Reads /ask/stream: reports each stage and each piece of the answer as it's
// written, and returns the answer (the /ask response). onText gets one piece at
// a time; reset means drop what was shown (it wasn't the answer after all).
export class StreamError extends Error {}
export async function readAnswerStream(
  res: Response,
  onStage: (e: { stage: string; state: string; [k: string]: unknown }) => void,
  onText?: (piece: { text: string; reset: boolean }) => void
): Promise<Record<string, unknown>> {
  const reader = res.body?.getReader();
  if (!reader) throw new StreamError("The answer didn't arrive. Try again.");
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      const event = JSON.parse(line.slice(6));
      if (event.type === "stage") onStage(event);
      else if (event.type === "text") onText?.({ text: String(event.text ?? ""), reset: !!event.reset });
      else if (event.type === "result") return event.result;
      else if (event.type === "error") throw new StreamError(event.detail ?? "Answering failed.");
    }
  }
  throw new StreamError("The answer stopped arriving. Try again.");
}
