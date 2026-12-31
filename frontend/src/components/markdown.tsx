import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import type { ReactNode } from "react";

// A minimal Markdown syntax-tree node, enough to find [n] markers in text.
type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };
const CITE = /\[(\d{1,3})\]/g;

// Turns [n] in ordinary text into links to #cite-n. Code spans and blocks hold
// no text children, so markers inside code are left alone; existing links too.
function linkCitations(node: MdNode) {
  if (!node.children || node.type === "link" || node.type === "linkReference") return;
  const out: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && child.value && child.value.match(CITE)) {
      let last = 0;
      for (const m of child.value.matchAll(CITE)) {
        if (m.index > last) out.push({ type: "text", value: child.value.slice(last, m.index) });
        out.push({ type: "link", url: `#cite-${m[1]}`, children: [{ type: "text", value: m[0] }] });
        last = m.index + m[0].length;
      }
      if (last < child.value.length) out.push({ type: "text", value: child.value.slice(last) });
    } else {
      linkCitations(child);
      out.push(child);
    }
  }
  node.children = out;
}

function remarkCitations() {
  return (tree: MdNode) => linkCitations(tree);
}

// A clickable [n] that opens that passage in the Citations tab.
export function CiteButton({ n, onCite }: { n: number; onCite: (n: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => onCite(n)}
      aria-label={`Show source ${n}`}
      title={`Show source ${n}`}
      className="rounded px-0.5 font-semibold text-accent underline decoration-accent/40 underline-offset-2 transition-colors hover:bg-accent/15 hover:decoration-accent"
    >
      [{n}]
    </button>
  );
}

// Plain-text answers: the same buttons, found by splitting the text.
export function withCitations(text: string, citable: Set<number>, onCite: (n: number) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const n = Number(m[1]);
    if (!citable.has(n)) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<CiteButton key={`${m.index}-${n}`} n={n} onCite={onCite} />);
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

// Renders an answer's Markdown with the app's styles. Raw HTML in the text is
// not rendered (react-markdown's safe default). With onCite, [n] markers that
// match a retrieved passage become buttons.
export function Markdown({
  children,
  onCite,
  citable,
}: {
  children: string;
  onCite?: (n: number) => void;
  citable?: Set<number>;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={onCite ? [remarkGfm, remarkCitations] : [remarkGfm]}
      components={{
        p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
        h1: ({ children }) => <h3 className="mb-2 text-base font-bold">{children}</h3>,
        h2: ({ children }) => <h3 className="mb-2 text-base font-bold">{children}</h3>,
        h3: ({ children }) => <h4 className="mb-2 font-bold">{children}</h4>,
        ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5">{children}</ul>,
        ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5">{children}</ol>,
        blockquote: ({ children }) => (
          <blockquote className="mb-2 border-l-2 border-accent/40 pl-3 text-muted-foreground">{children}</blockquote>
        ),
        a: ({ href, children }) => {
          if (href?.startsWith("#cite-")) {
            const n = Number(href.slice(6));
            return onCite && citable?.has(n) ? <CiteButton n={n} onCite={onCite} /> : <>{children}</>;
          }
          return (
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline">
              {children}
            </a>
          );
        },
        code: ({ children }) => (
          <code className="rounded bg-muted-foreground/15 px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>
        ),
        pre: ({ children }) => (
          <pre className="mb-2 overflow-x-auto rounded-lg bg-muted-foreground/15 p-3 font-mono text-[0.85em] [&_code]:bg-transparent [&_code]:p-0">
            {children}
          </pre>
        ),
        table: ({ children }) => (
          <div className="mb-2 overflow-x-auto">
            <table className="w-full border-collapse text-left">{children}</table>
          </div>
        ),
        th: ({ children }) => <th className="border-b border-muted-foreground/30 px-2 py-1 font-semibold">{children}</th>,
        td: ({ children }) => <td className="border-b border-muted-foreground/15 px-2 py-1">{children}</td>,
      }}
    >
      {children}
    </ReactMarkdown>
  );
}
