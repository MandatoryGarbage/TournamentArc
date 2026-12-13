import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ImageCropDialog } from "./image-crop-dialog";

// react-easy-crop measures the DOM, which jsdom can't do: a stand-in that reports a crop is enough here.
vi.mock("react-easy-crop", () => ({
  default: ({
    aspect,
    onCropComplete,
  }: {
    aspect: number;
    onCropComplete: (a: unknown, b: unknown) => void;
  }) => (
    <button
      type="button"
      data-aspect={aspect}
      onClick={() => onCropComplete({}, { x: 0, y: 0, width: 10, height: 10 })}
    >
      cropper
    </button>
  ),
}));

let failToLoad = false;
beforeEach(() => {
  failToLoad = false;
  vi.stubGlobal(
    "Image",
    class {
      onerror: (() => void) | null = null;
      set src(_: string) {
        if (failToLoad) queueMicrotask(() => this.onerror?.());
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const file = new File(["x"], "me.png", { type: "image/png" });

describe("ImageCropDialog", () => {
  it("shows the cropper at the given shape, and Cancel calls onCancel", async () => {
    const onCancel = vi.fn();
    const { user } = renderWithTheme(
      <ImageCropDialog open file={file} aspect={1.9} onCancel={onCancel} onCropped={vi.fn()} />,
    );

    expect(await screen.findByText("cropper")).toHaveAttribute("data-aspect", "1.9");
    // Nothing to confirm until the cropper has reported a crop.
    expect(screen.getByRole("button", { name: "Use this crop" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("can confirm once there's a crop", async () => {
    const { user } = renderWithTheme(
      <ImageCropDialog open file={file} aspect={1} onCancel={vi.fn()} onCropped={vi.fn()} />,
    );

    await user.click(await screen.findByText("cropper"));

    expect(screen.getByRole("button", { name: "Use this crop" })).toBeEnabled();
  });

  it("says so when the file can't be read as a picture, and can't be confirmed", async () => {
    failToLoad = true;
    renderWithTheme(<ImageCropDialog open file={file} aspect={1} onCancel={vi.fn()} onCropped={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("can't be read as a picture");
    expect(screen.getByRole("button", { name: "Use this crop" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  });
});
