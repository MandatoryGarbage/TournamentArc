import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/** Only these protocols become links. Everything else (`javascript:`, `data:`, `vbscript:`, relative URLs, ...) is dropped. */
const SAFE_URL = /^(https?:|mailto:)/i;

export function safeUrl(url: string): string {
  return SAFE_URL.test(url.trim()) ? url : "";
}

const ALLOWED_ELEMENTS = [
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "em",
  "del",
  "ul",
  "ol",
  "li",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "blockquote",
  "code",
  "pre",
  "hr",
];

/** react-markdown passes the hast `node` along; keep it off the DOM. */
function strip<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const { node: _node, ...rest } = props;
  return rest;
}

// Headings start at h3: the page's own h1 and h2 headings come first.
const components: Components = {
  a({ href, children }) {
    // No usable href (a blocked protocol): show the text, not a link.
    if (!href) return <>{children}</>;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className="text-event-accent underline underline-offset-2 break-words"
      >
        {children}
      </a>
    );
  },
  h1: (p) => <h3 className="mt-2 text-xl font-semibold first:mt-0" {...strip(p)} />,
  h2: (p) => <h3 className="mt-2 text-lg font-semibold first:mt-0" {...strip(p)} />,
  h3: (p) => <h4 className="mt-1 text-base font-semibold first:mt-0" {...strip(p)} />,
  h4: (p) => <h5 className="mt-1 text-base font-semibold first:mt-0" {...strip(p)} />,
  h5: (p) => <h6 className="mt-1 text-sm font-semibold first:mt-0" {...strip(p)} />,
  h6: (p) => <h6 className="mt-1 text-sm font-semibold first:mt-0" {...strip(p)} />,
  ul: (p) => <ul className="list-disc pl-6" {...strip(p)} />,
  ol: (p) => <ol className="list-decimal pl-6" {...strip(p)} />,
  table: (p) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm" {...strip(p)} />
    </div>
  ),
  th: (p) => <th className="border px-2 py-1 text-left font-semibold" {...strip(p)} />,
  td: (p) => <td className="border px-2 py-1" {...strip(p)} />,
  blockquote: (p) => <blockquote className="border-l-2 pl-3 text-muted-foreground" {...strip(p)} />,
  code: (p) => <code className="rounded bg-muted px-1 font-mono text-sm" {...strip(p)} />,
  // A fenced block: the block carries the background, so its `code` drops the inline pill styling.
  pre: (p) => (
    <pre
      className="overflow-x-auto rounded bg-muted p-3 font-mono text-sm [&>code]:bg-transparent [&>code]:p-0"
      {...strip(p)}
    />
  ),
};

/**
 * Renders an Event or Tournament description: Markdown with headings, bold, italic, lists, links and
 * tables. Raw HTML is dropped (never rendered), images are not supported, and links are limited to
 * http, https and mailto. The editor's Preview uses this too, so it shows what the public sees. Single
 * line breaks stay line breaks, so descriptions written as plain text before Markdown still look right.
 */
export function MarkdownContent({ children, className }: { children: string; className?: string }) {
  return (
    <div
      className={cn("flex max-w-prose flex-col gap-3 break-words", className)}
      data-slot="markdown-content"
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        skipHtml
        allowedElements={ALLOWED_ELEMENTS}
        unwrapDisallowed
        urlTransform={safeUrl}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
