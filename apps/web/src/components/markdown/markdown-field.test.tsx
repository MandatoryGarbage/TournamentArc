import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import type { UploadedImage } from "@tournamentarc/shared";
import { MarkdownField } from "./markdown-field";
import { applyFormat } from "./markdown-format";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/app/image-actions", () => ({ uploadImageAction: upload }));

const uploaded = (id: string): ActionResult<UploadedImage> => ({
  ok: true,
  value: { id, kind: "DESCRIPTION", urls: { md: `/img/${id}/md` } },
});
const png = (name = "map.png") => new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });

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

  describe("images", () => {
    beforeEach(() => upload.mockReset());

    it("uploads a picked image and inserts it at the cursor with the alt text selected", async () => {
      upload.mockResolvedValue(uploaded("img1"));
      const user = userEvent.setup();
      render(<Harness initial="Intro" maxLength={500} />);
      const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
      box.setSelectionRange(5, 5);
      await user.upload(screen.getByTestId("markdown-image-input"), png());

      expect(box).toHaveValue("Intro\n\n![Describe the image](/img/img1/md)");
      const form = upload.mock.calls[0]![0] as FormData;
      expect(form.get("kind")).toBe("DESCRIPTION");
      expect(form.get("file")).toBeInstanceOf(File);
      expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("Describe the image");
    });

    it("shows the inserted image in Preview", async () => {
      upload.mockResolvedValue(uploaded("img2"));
      const user = userEvent.setup();
      render(<Harness maxLength={500} />);
      await user.upload(screen.getByTestId("markdown-image-input"), png());
      await user.click(screen.getByRole("tab", { name: "Preview" }));
      expect(screen.getByRole("img", { name: "Describe the image" })).toHaveAttribute("src", "/img/img2/md");
    });

    it("uploads a pasted image and inserts it", async () => {
      upload.mockResolvedValue(uploaded("img3"));
      render(<Harness maxLength={500} />);
      const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
      fireEvent.paste(box, { clipboardData: { files: [png("clip.png")], items: [], types: ["Files"] } });
      await waitFor(() => expect(box).toHaveValue("![Describe the image](/img/img3/md)"));
    });

    it("pastes the text when the clipboard holds a picture of it too", () => {
      render(<Harness maxLength={500} />);
      const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
      const clipboardData = { files: [png("clip.png")], items: [], types: ["text/plain", "Files"] };
      // True means the browser's own paste wasn't cancelled.
      expect(fireEvent.paste(box, { clipboardData })).toBe(true);
      expect(upload).not.toHaveBeenCalled();
    });

    it("uploads a dropped image", async () => {
      upload.mockResolvedValue(uploaded("img4"));
      render(<Harness maxLength={500} />);
      const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
      fireEvent.drop(box, { dataTransfer: { files: [png()], items: [], types: ["Files"] } });
      await waitFor(() => expect(box).toHaveValue("![Describe the image](/img/img4/md)"));
    });

    it("ignores a dropped file that isn't an image", () => {
      render(<Harness maxLength={500} />);
      const box = screen.getByLabelText<HTMLTextAreaElement>("Description");
      fireEvent.drop(box, {
        dataTransfer: {
          files: [new File(["x"], "a.txt", { type: "text/plain" })],
          items: [],
          types: ["Files"],
        },
      });
      expect(upload).not.toHaveBeenCalled();
    });

    it("shows the server's reason when the upload fails, and leaves the text alone", async () => {
      upload.mockResolvedValue({
        ok: false,
        error: {
          kind: "RuleViolationError",
          rule: "IMAGE_NOT_SUPPORTED",
          message: "Only JPEG, PNG and WebP images work.",
        },
      });
      const user = userEvent.setup();
      render(<Harness initial="Hi" maxLength={500} />);
      await user.upload(screen.getByTestId("markdown-image-input"), png());
      expect(await screen.findByRole("alert")).toHaveTextContent("Only JPEG, PNG and WebP images work.");
      expect(screen.getByLabelText("Description")).toHaveValue("Hi");
    });

    it("says so when the request fails", async () => {
      upload.mockResolvedValue({ ok: false, error: { kind: "NetworkError" } });
      const user = userEvent.setup();
      render(<Harness maxLength={500} />);
      await user.upload(screen.getByTestId("markdown-image-input"), png());
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't reach the server");
    });

    it("refuses a file over 5 MB without uploading it", async () => {
      const user = userEvent.setup();
      render(<Harness maxLength={500} />);
      const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" });
      await user.upload(screen.getByTestId("markdown-image-input"), big);
      expect(await screen.findByRole("alert")).toHaveTextContent("That image is 5.0 MB. The limit is 5 MB.");
      expect(upload).not.toHaveBeenCalled();
    });

    it("stops at 20 images", async () => {
      const twenty = Array.from({ length: 20 }, (_, i) => `![x](/img/i${i}/md)`).join("\n\n");
      const user = userEvent.setup();
      render(<Harness initial={twenty} maxLength={5000} />);
      await user.upload(screen.getByTestId("markdown-image-input"), png());
      expect(await screen.findByRole("alert")).toHaveTextContent("at most 20 images");
      expect(upload).not.toHaveBeenCalled();
    });

    it("warns while the text holds more than 20 images", () => {
      const twentyOne = Array.from({ length: 21 }, (_, i) => `![x](/img/i${i}/md)`).join("\n\n");
      render(<Harness initial={twentyOne} maxLength={5000} />);
      expect(screen.getByRole("alert")).toHaveTextContent("at most 20 images");
    });
  });
});
