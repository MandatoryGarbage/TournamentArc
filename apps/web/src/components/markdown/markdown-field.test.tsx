import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { MarkdownField } from "./markdown-field";
import { applyFormat } from "./markdown-format";

function Harness({ initial = "", maxLength = 100 }: { initial?: string; maxLength?: number }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="d">Description</label>
      <MarkdownField id="d" value={value} onChange={setValue} maxLength={maxLength} />
    </>
  );
}

describe("MarkdownField", () => {
  it("edits in Write and shows the same rendering in Preview", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText("Description"), "**hi**");
    await user.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByText("hi").tagName).toBe("STRONG");
    await user.click(screen.getByRole("tab", { name: "Write" }));
    expect(screen.getByLabelText("Description")).toHaveValue("**hi**");
  });

  it("says when there is nothing to preview", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByText("Nothing to preview.")).toBeInTheDocument();
  });

  it("switches tabs from the keyboard", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    screen.getByRole("tab", { name: "Write" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Preview" })).toHaveAttribute("aria-selected", "true");
  });

  it("inserts bold around the selection from the toolbar", async () => {
    const user = userEvent.setup();
    render(<Harness initial="hello world" />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
    box.setSelectionRange(0, 5);
    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(box).toHaveValue("**hello** world");
  });

  it("inserts a table and a link", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Description").value).toContain("| --- | --- |");
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Description").value).toContain("](https://)");
  });

  it("shows the character count and caps the length", async () => {
    const user = userEvent.setup();
    render(<Harness initial="abc" maxLength={10} />);
    expect(screen.getByText("3 / 10")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Description"), "defghijklm");
    expect(screen.getByText("10 / 10")).toBeInTheDocument();
  });

  it("doesn't let a toolbar insert go past the max length", async () => {
    const user = userEvent.setup();
    render(<Harness initial="abc" maxLength={10} />);
    await user.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByLabelText("Description")).toHaveValue("abc");
  });
});

describe("applyFormat", () => {
  it("makes lists out of the selected lines", () => {
    expect(applyFormat("a\nb\nc", 0, 5, "bulleted").value).toBe("- a\n- b\n- c");
    expect(applyFormat("a\nb", 0, 3, "numbered").value).toBe("1. a\n2. b");
    expect(applyFormat("- a\n- b", 0, 7, "numbered").value).toBe("1. a\n2. b");
  });

  it("makes the current line a heading", () => {
    expect(applyFormat("one\ntwo", 5, 5, "heading").value).toBe("one\n## two");
  });

  it("wraps italic with a placeholder when nothing is selected", () => {
    expect(applyFormat("", 0, 0, "italic").value).toBe("*italic text*");
  });
});
