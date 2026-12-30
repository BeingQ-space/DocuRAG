import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Renders an answer's Markdown with the app's styles. Raw HTML in the text is
// not rendered (react-markdown's safe default).
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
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
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline">
            {children}
          </a>
        ),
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
