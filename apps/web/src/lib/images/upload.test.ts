import { MAX_IMAGE_BYTES } from "@tournamentarc/shared";
import { describe, expect, it, vi } from "vitest";
import { failureMessage } from "@/lib/operations/messages";
import { uploadImageFile } from "./upload";

const uploaded = { id: "img1", kind: "AVATAR" as const, urls: {} };

describe("uploadImageFile", () => {
  it("sends the kind and file through the action", async () => {
    const upload = vi.fn(async (_form: FormData) => ({ ok: true as const, value: uploaded }));
    const result = await uploadImageFile(upload, "AVATAR", new Blob(["x"]), "a.png");

    expect(result).toEqual({ ok: true, value: uploaded });
    const form = upload.mock.calls[0]![0];
    expect(form.get("kind")).toBe("AVATAR");
    expect((form.get("file") as File).name).toBe("a.png");
  });

  it("sends a picture of exactly the limit", async () => {
    const upload = vi.fn(async (_form: FormData) => ({ ok: true as const, value: uploaded }));
    await uploadImageFile(upload, "DESCRIPTION", new Blob([new Uint8Array(MAX_IMAGE_BYTES)]));
    expect(upload).toHaveBeenCalledOnce();
  });

  it("refuses a picture over the limit without calling the action", async () => {
    const upload = vi.fn();
    const result = await uploadImageFile(
      upload,
      "EVENT_BANNER",
      new Blob([new Uint8Array(7.5 * 1024 * 1024)]),
    );

    expect(upload).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("ImageTooLargeError");
    expect(failureMessage(result.error)).toBe("That image is 7.5 MB. The limit is 5 MB.");
  });

  it("passes the server's own refusal (5 to 6 MB is read by the action) through unchanged", async () => {
    const refusal = {
      ok: false as const,
      error: { kind: "RuleViolationError" as const, rule: "IMAGE_TOO_LARGE" as const, message: "Too big" },
    };
    const result = await uploadImageFile(
      vi.fn(async () => refusal),
      "AVATAR",
      new Blob(["x"]),
    );
    expect(result).toBe(refusal);
  });
});
