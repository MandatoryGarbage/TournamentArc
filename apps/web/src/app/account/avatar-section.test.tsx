import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { AvatarSection, type AvatarActions } from "./avatar-section";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

// How many extra bytes the fake crop produces, to make an oversized picture.
const crop = vi.hoisted(() => ({ extraBytes: 0 }));

// The crop itself is tested with the dialog: here choosing a file and confirming hands over a Blob.
vi.mock("@/components/images/image-crop-dialog", () => ({
  ImageCropDialog: ({
    open,
    onCropped,
    onCancel,
  }: {
    open: boolean;
    onCropped: (blob: Blob) => void;
    onCancel: () => void;
  }) =>
    open ? (
      <div>
        <button
          onClick={() =>
            onCropped(new Blob(["cropped", new Uint8Array(crop.extraBytes)], { type: "image/jpeg" }))
          }
        >
          confirm crop
        </button>
        <button onClick={onCancel}>cancel crop</button>
      </div>
    ) : null,
}));

const ok = <T,>(value: T): ActionResult<T> => ({ ok: true, value });

function actions(overrides: Partial<AvatarActions> = {}): AvatarActions {
  return {
    upload: vi.fn(async () => ok({ id: "img1", kind: "AVATAR" as const, urls: {} })),
    set: vi.fn(async () => ok(undefined)),
    remove: vi.fn(async () => ok(undefined)),
    ...overrides,
  };
}

async function choose(user: ReturnType<typeof renderWithTheme>["user"]) {
  await user.upload(
    screen.getByLabelText("Choose a picture"),
    new File(["x"], "me.png", { type: "image/png" }),
  );
}

describe("AvatarSection", () => {
  it("uploads the cropped picture as an AVATAR, then makes it the avatar", async () => {
    const fake = actions();
    const onChanged = vi.fn();
    window.addEventListener("tournamentarc:avatar-changed", onChanged);
    const { user } = renderWithTheme(
      <AvatarSection name="Alice" src="https://cdn.discordapp.com/a.png" hasCustom={false} actions={fake} />,
    );

    expect(screen.getByRole("button", { name: "Upload a picture" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove picture" })).not.toBeInTheDocument();
    await choose(user);
    await user.click(screen.getByRole("button", { name: "confirm crop" }));

    expect(await screen.findByText("Avatar saved")).toBeInTheDocument();
    const form = vi.mocked(fake.upload).mock.calls[0]![0];
    expect(form.get("kind")).toBe("AVATAR");
    expect((form.get("file") as File).name).toBe("avatar.jpg");
    expect(fake.set).toHaveBeenCalledWith({ imageId: "img1" });
    expect(onChanged).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    window.removeEventListener("tournamentarc:avatar-changed", onChanged);
  });

  it("says a cropped picture over 5 MB is too large, without uploading it or offering Retry", async () => {
    crop.extraBytes = 7.5 * 1024 * 1024;
    try {
      const fake = actions();
      const { user } = renderWithTheme(
        <AvatarSection name="Alice" src={null} hasCustom={false} actions={fake} />,
      );
      await choose(user);
      await user.click(screen.getByRole("button", { name: "confirm crop" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("That image is 7.5 MB. The limit is 5 MB.");
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      expect(fake.upload).not.toHaveBeenCalled();
      expect(fake.set).not.toHaveBeenCalled();
    } finally {
      crop.extraBytes = 0;
    }
  });

  it("shows the server's reason when the upload is refused, and doesn't set anything", async () => {
    const fake = actions({
      upload: vi.fn(async () => ({
        ok: false as const,
        error: {
          kind: "RuleViolationError" as const,
          rule: "IMAGE_LIMIT_REACHED" as const,
          message: "You can upload 50 images in 24 hours. Try again after 3:00 PM.",
        },
      })),
    });
    const { user } = renderWithTheme(
      <AvatarSection name="Alice" src={null} hasCustom={false} actions={fake} />,
    );

    await choose(user);
    await user.click(screen.getByRole("button", { name: "confirm crop" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You can upload 50 images in 24 hours");
    expect(fake.set).not.toHaveBeenCalled();
  });

  it("uploads nothing when the crop is cancelled", async () => {
    const fake = actions();
    const { user } = renderWithTheme(
      <AvatarSection name="Alice" src={null} hasCustom={false} actions={fake} />,
    );

    await choose(user);
    await user.click(screen.getByRole("button", { name: "cancel crop" }));

    expect(fake.upload).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "confirm crop" })).not.toBeInTheDocument();
  });

  it("replaces and removes a custom avatar", async () => {
    const fake = actions();
    const { user } = renderWithTheme(
      <AvatarSection name="Alice" src="/img/old/md" hasCustom actions={fake} />,
    );

    expect(screen.getByRole("button", { name: "Replace picture" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove picture" }));

    await waitFor(() => expect(fake.remove).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Picture removed")).toBeInTheDocument();
  });

  it("shows the first letter of the name when there's no picture at all", () => {
    renderWithTheme(<AvatarSection name="alice" src={null} hasCustom={false} actions={actions()} />);

    expect(screen.getByRole("img", { name: "Your avatar" })).toHaveTextContent("A");
  });
});
