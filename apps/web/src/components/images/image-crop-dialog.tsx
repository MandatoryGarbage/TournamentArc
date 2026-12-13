"use client";

import { useEffect, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// A crop-before-upload dialog (ADR-0006: "cropped by the User before upload"). Generic: it knows nothing
// about what the image is for. The caller gives it the chosen file and the shape (`aspect`, width over
// height) and gets the cropped picture back as a Blob, to upload. Nothing leaves the browser here.

/** The longest side of the cropped picture by default. Bigger crops are scaled down, which keeps the upload small. */
const DEFAULT_MAX_OUTPUT = 1600;

export interface ImageCropDialogProps {
  open: boolean;
  /** The picture to crop, as chosen by the User. */
  file: File | null;
  /** Width over height of the crop: 1 for a square avatar, 1200 / 630 for a banner. */
  aspect: number;
  onCancel: () => void;
  /** The cropped picture, a JPEG (or a PNG if the file was one). The caller closes the dialog. */
  onCropped: (blob: Blob) => void;
  /** The longest side of the result in pixels, default 1600. */
  maxOutput?: number;
  /** Replaces the title ("Crop the picture"). */
  title?: string;
}

export function ImageCropDialog({
  open,
  file,
  aspect,
  onCancel,
  onCropped,
  maxOutput = DEFAULT_MAX_OUTPUT,
  title = "Crop the picture",
}: ImageCropDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Drag to move the picture, and use the slider to zoom.</DialogDescription>
        </DialogHeader>
        {/* Keyed by the file, so choosing another starts the crop over. */}
        {file && (
          <CropBody
            key={`${file.name}:${file.size}:${file.lastModified}`}
            file={file}
            aspect={aspect}
            maxOutput={maxOutput}
            onCancel={onCancel}
            onCropped={onCropped}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CropBody({
  file,
  aspect,
  maxOutput,
  onCancel,
  onCropped,
}: Pick<ImageCropDialogProps, "aspect" | "onCancel" | "onCropped"> & { file: File; maxOutput: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [working, setWorking] = useState(false);

  // The file as a data URL: no object URL to release, and the same picture is drawn on the canvas later.
  useEffect(() => {
    let live = true;
    const reader = new FileReader();
    reader.onload = () => {
      if (!live) return;
      const dataUrl = String(reader.result);
      // The Cropper doesn't report a picture that fails to load, so check it here.
      const probe = new Image();
      probe.onerror = () => live && setUnreadable(true);
      probe.src = dataUrl;
      setUrl(dataUrl);
    };
    reader.onerror = () => live && setUnreadable(true);
    reader.readAsDataURL(file);
    return () => {
      live = false;
    };
  }, [file]);

  async function confirm() {
    if (!url || !area) return;
    setWorking(true);
    try {
      onCropped(
        await cropToBlob(url, area, file.type === "image/png" ? "image/png" : "image/jpeg", maxOutput),
      );
    } catch {
      setUnreadable(true);
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      {unreadable ? (
        <p role="alert" className="text-sm text-destructive">
          This file can&apos;t be read as a picture. Choose a JPEG, PNG or WebP image.
        </p>
      ) : (
        <>
          <div className="relative h-72 w-full overflow-hidden rounded-md bg-muted">
            {url && (
              <Cropper
                image={url}
                crop={crop}
                zoom={zoom}
                aspect={aspect}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={(_, pixels) => setArea(pixels)}
              />
            )}
          </div>
          <label className="flex items-center gap-3 text-sm">
            Zoom
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              className="flex-1"
            />
          </label>
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void confirm()} disabled={unreadable || !area || working}>
          {working ? "Cropping…" : "Use this crop"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Draws the cropped area of the picture on a canvas, scaled down to `maxOutput` on its longest side, and encodes it. */
export async function cropToBlob(
  url: string,
  area: Pick<Area, "x" | "y" | "width" | "height">,
  type: "image/jpeg" | "image/png",
  maxOutput: number,
): Promise<Blob> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const scale = Math.min(1, maxOutput / Math.max(area.width, area.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  if (type === "image/jpeg") {
    // JPEG has no transparency: a transparent source would turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode"))), type, 0.92);
  });
}
