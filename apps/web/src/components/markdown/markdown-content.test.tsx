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

  it("renders no script, no raw HTML and no images", () => {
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
