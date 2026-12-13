"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { MAX_IMAGE_BYTES } from "@tournamentarc/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The longest side of the cropped image, in pixels. The server shrinks it to the sizes it keeps (ADR-0006). */
const MAX_OUTPUT_SIDE = 2000;

export interface ImageCropDialogProps {
  open: boolean;
  /** The image the User picked. Nothing is shown while it's `null`. */
  file: File | null;
  /** Width divided by height of the crop: 1 for a square, 1200 / 630 for a banner. */
  aspect: number;
  /** Cancelled, or closed some other way. Nothing is uploaded. */
  onCancel: () => void;
  /** The cropped image, a PNG (when the picture is one and fits the upload limit) or a JPEG. */
  onCropped: (blob: Blob) => void;
  /** The dialog's title. */
  title?: string;
}

/**
 * Lets the User move and zoom a picture inside a fixed-shape frame, then hands back what's inside it.
 * It crops in the browser (canvas), so only the cropped image is uploaded (ADR-0006: avatars, banners
 * and logos have fixed aspect ratios and are cropped before upload). Generic: it knows nothing about
 * what the image is for.
 */
export function ImageCropDialog({
  open,
  file,
  aspect,
  onCancel,
  onCropped,
  title = "Crop image",
}: ImageCropDialogProps) {
  return (
    <Dialog open={open && file !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-xl">
        {file && (
          <CropBody
            key={`${file.name}-${file.size}-${file.lastModified}`}
            {...{ file, aspect, title }}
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
  title,
  onCancel,
  onCropped,
}: Required<Pick<ImageCropDialogProps, "aspect" | "title" | "onCancel" | "onCropped">> & { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    // Only a picture that decodes gets the cropper. A file that isn't one (or a broken one) is told
    // right away, before anything is cropped.
    let current = true;
    loadImage(objectUrl).then(
      () => current && setUrl(objectUrl),
      () => {
        if (current) setError("This file isn't a picture we can read. Choose a JPEG, PNG or WebP image.");
      },
    );
    return () => {
      current = false;
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  async function confirm() {
    if (!url || !area || working) return;
    setWorking(true);
    setError(null);
    try {
      onCropped(await cropToBlob(url, area, file.type));
    } catch {
      setError("Couldn't read this image. Try another file.");
      setWorking(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Drag to move the picture, and use the slider to zoom.</DialogDescription>
      </DialogHeader>
      <div className="relative h-72 overflow-hidden rounded-md bg-muted sm:h-80" data-testid="crop-area">
        {url && (
          <Cropper
            image={url}
            crop={crop}
            zoom={zoom}
            aspect={aspect}
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={(_, pixels) => setArea(pixels)}
            onMediaLoaded={() => setError(null)}
          />
        )}
      </div>
      <div className="flex items-center gap-3">
        <label htmlFor="image-crop-zoom" className="text-sm font-medium">
          Zoom
        </label>
        <input
          id="image-crop-zoom"
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-full accent-primary"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={working}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void confirm()} disabled={!area || working || error !== null}>
          {working && <LoaderCircleIcon className="animate-spin" aria-hidden />}
          Use this crop
        </Button>
      </DialogFooter>
    </>
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image couldn't be read"));
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No image"))), type, quality),
  );
}

/** Draws `area` (in the picture's own pixels) of the image at `url` onto a canvas and encodes it. */
async function cropToBlob(url: string, area: Area, sourceType: string): Promise<Blob> {
  const image = await loadImage(url);
  const scale = Math.min(1, MAX_OUTPUT_SIDE / Math.max(area.width, area.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);

  // A PNG or WebP can have transparency (a logo), which a JPEG would turn black. PNG is lossless, so a
  // photo saved as PNG may be too big to upload: then it's a JPEG on white.
  if (sourceType === "image/png" || sourceType === "image/webp") {
    const png = await canvasBlob(canvas, "image/png");
    if (png.size <= MAX_IMAGE_BYTES) return png;
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvasBlob(canvas, "image/jpeg", 0.92);
}
