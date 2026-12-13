import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownContent } from "./markdown-content";

function html(md: string) {
  const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
  return container;
}

describe("MarkdownContent", () => {
  it("renders headings, bold, italic, lists and tables", () => {
    html(
      [
        "# Schedule",
        "",
        "**bold** and *italic*",
        "",
        "- one",
        "- two",
        "",
        "1. first",
        "2. second",
        "",
        "| Day | Time |",
        "| --- | --- |",
        "| Sat | 10:00 |",
      ].join("\n"),
    );
    expect(screen.getByRole("heading", { name: "Schedule" })).toBeInTheDocument();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("italic").tagName).toBe("EM");
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "10:00" })).toBeInTheDocument();
  });

  it("opens links in a new tab with a safe rel", () => {
    html("[Discord](https://discord.gg/abc) and [mail](mailto:a@b.co)");
    for (const name of ["Discord", "mail"]) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    }
    expect(screen.getByRole("link", { name: "Discord" })).toHaveAttribute("href", "https://discord.gg/abc");
  });

  it.each([
    ["javascript", "[x](javascript:alert(1))"],
    ["uppercase javascript", "[x](JaVaScRiPt:alert(1))"],
    ["data", "[x](data:text/html,<script>alert(1)</script>)"],
    ["vbscript", "[x](vbscript:msgbox(1))"],
    ["relative", "[x](/admin)"],
    ["autolink javascript", "<javascript:alert(1)>"],
  ])("never renders a %s URL as a link", (_name, md) => {
    const c = html(md);
    expect(screen.queryByRole("link")).toBeNull();
    expect(c.innerHTML).not.toMatch(/href/i);
  });

  it("keeps the text of a blocked link", () => {
    html("[click me](javascript:alert(1))");
    expect(screen.getByText("click me")).toBeInTheDocument();
  });

  it("renders no script and no raw HTML", () => {
    const c = html(
      [
        "<script>alert(1)</script>",
        "",
        "<img src=x onerror=alert(1)>",
        "",
        "<b onclick=alert(1)>raw</b> <iframe src='https://evil.example'></iframe>",
        "",
        "![pic](https://example.com/a.png)",
      ].join("\n"),
    );
    expect(c.querySelector("script, img, iframe, b, [onerror], [onclick]")).toBeNull();
    expect(c.innerHTML).not.toMatch(/onerror|onclick|<script/i);
  });

  it.each([
    ["an external URL", "![x](https://example.com/a.png)"],
    ["an http URL", "![x](http://example.com/a.png)"],
    ["a protocol-relative URL", "![x](//example.com/img/abc/md)"],
    ["a data URL", "![x](data:image/png;base64,iVBORw0KGgo=)"],
    ["a javascript URL", "![x](javascript:alert(1))"],
    ["another relative path", "![x](/uploads/abc.png)"],
    ["a relative file", "![x](abc.png)"],
    ["/img with a query string", "![x](/img/abc/md?x=https://evil.example)"],
    ["/img with another path after it", "![x](/img/abc/md/extra)"],
    ["/img with a size that doesn't exist", "![x](/img/abc/huge)"],
    ["/img with no size", "![x](/img/abc)"],
    ["/img going up a directory", "![x](/img/../admin/md)"],
    ["/img with a hostile id", '![x](/img/a"onerror=alert(1)/md)'],
    ["a reference-style external image", "![x][1]\n\n[1]: https://example.com/a.png"],
    ["a raw img tag", '<img src="/img/abc/md" alt="x">'],
    ["a raw img with an external src", '<img src="https://example.com/a.png">'],
    ["a link's own /img path", "[x](/img/abc/md)"],
  ])("renders nothing for %s", (_name, md) => {
    const c = html(md);
    expect(c.querySelector("img, picture, source, a")).toBeNull();
    expect(c.innerHTML).not.toMatch(/example\.com|data:|javascript:|src=/i);
  });

  it("renders an image of ours with its alt text, lazy loading and room reserved", () => {
    const c = render(
      <MarkdownContent images={{ "/img/abc123/md": { width: 1600, height: 900 } }}>
        {"![Venue map](/img/abc123/md)"}
      </MarkdownContent>,
    ).container;
    const img = c.querySelector("img")!;
    expect(img).toHaveAttribute("src", "/img/abc123/md");
    expect(img).toHaveAttribute("alt", "Venue map");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("width", "1600");
    expect(img).toHaveAttribute("height", "900");
    expect(img).toHaveClass("max-w-full", "h-auto");
  });

  it("shows an image of ours without a size when the sizes aren't given, as in the editor's preview", () => {
    const img = html("![x](/img/abc_123-X/md)").querySelector("img")!;
    expect(img).toHaveAttribute("src", "/img/abc_123-X/md");
    expect(img).not.toHaveAttribute("width");
  });

  it("drops an image of ours that isn't among the page's images (removed or taken down)", () => {
    const c = render(
      <MarkdownContent images={{ "/img/there/md": { width: 10, height: 10 } }}>
        {"![a](/img/gone/md) ![b](/img/there/md)"}
      </MarkdownContent>,
    ).container;
    expect([...c.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["/img/there/md"]);
  });

  it("keeps single line breaks from old plain-text descriptions", () => {
    const c = html("Line one\nLine two\n\nNew paragraph");
    expect(c.querySelectorAll("p")).toHaveLength(2);
    expect(c.querySelectorAll("p")[0]?.querySelectorAll("br")).toHaveLength(1);
    expect(c.querySelectorAll("p")[0]?.innerHTML).toBe("Line one<br>\nLine two");
  });

  it("styles a fenced code block as a block, not as inline code", () => {
    const container = html("Inline `code` here.\n\n```\nline one\nline two\n```");
    const pre = container.querySelector("pre")!;
    expect(pre).toHaveClass("overflow-x-auto");
    expect(pre.querySelector("code")).toHaveTextContent(/line one\s+line two/);
    expect(container.querySelector("p code")).toHaveClass("bg-muted");
  });

  it("shows plain text unchanged", () => {
    html("Bring a setup.");
    expect(screen.getByText("Bring a setup.")).toBeInTheDocument();
  });
});
