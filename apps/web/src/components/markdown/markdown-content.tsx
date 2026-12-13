import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { parseDescriptionImageSrc } from "@tournamentarc/shared";
import { cn } from "@/lib/utils";

/** Only these protocols become links. Everything else (`javascript:`, `data:`, `vbscript:`, relative URLs, ...) is dropped. */
const SAFE_URL = /^(https?:|mailto:)/i;

export function safeUrl(url: string): string {
  return SAFE_URL.test(url.trim()) ? url : "";
}

/**
 * The pixel size of the description images a page shows, by their `/img/<id>/<size>` address. The server
 * looks them up (`loadDescriptionImages`) so the page can reserve the space before an image loads.
 */
export type DescriptionImages = Record<string, { width: number; height: number }>;

/**
 * Only an `/img/<id>/<size>` path on our own domain becomes an image (ADR-0006); every other `src`
 * (external, `data:`, other relative paths) is dropped, because an image hosted elsewhere would show
 * its host the IP address of everyone who opens the page. Links keep `safeUrl`'s rules.
 */
function transformUrl(url: string, key: string): string {
  if (key === "src") return parseDescriptionImageSrc(url) ? url : "";
  return safeUrl(url);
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
  "img",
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
function componentsFor(images: DescriptionImages | undefined): Components {
  return { ...components, img: (props) => <DescriptionImage {...props} images={images} /> };
}

function DescriptionImage({
  src,
  alt,
  images,
}: {
  src?: string | Blob;
  alt?: string;
  images: DescriptionImages | undefined;
}) {
  // Checked again here, whatever the URL transform did: nothing else is ever put in a `src`.
  if (typeof src !== "string" || !parseDescriptionImageSrc(src)) return null;
  // With the page's images known, one that isn't among them was removed or taken down: show nothing.
  const size = images?.[src];
  if (images && !size) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served by our own /img route, already sized and WebP
    <img
      src={src}
      alt={alt ?? ""}
      loading="lazy"
      decoding="async"
      width={size?.width}
      height={size?.height}
      className="h-auto max-w-full rounded"
    />
  );
}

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
 * tables. Raw HTML is dropped (never rendered), links are limited to http, https and mailto, and an
 * image shows only if it's one of ours (`/img/<id>/<size>`, uploaded through the editor). The editor's Preview uses this too, so it shows what the public sees. Single
 * line breaks stay line breaks, so descriptions written as plain text before Markdown still look right.
 */
export function MarkdownContent({
  children,
  className,
  images,
}: {
  children: string;
  className?: string;
  /** The sizes of the images in `children`. Given: an image not in it shows nothing. Left out (the editor's preview): all show. */
  images?: DescriptionImages;
}) {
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
        urlTransform={transformUrl}
        components={componentsFor(images)}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
