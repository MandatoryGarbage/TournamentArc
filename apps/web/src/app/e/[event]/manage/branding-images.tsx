"use client";

import { imageUrl, type ImageKind, type UploadedImage } from "@tournamentarc/shared";
import { useRef, useState, type ChangeEvent } from "react";
import { ImageCropDialog } from "@/components/images/image-crop-dialog";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import type { SaveEventBrandingInput } from "./actions";

export type SaveBranding = (input: SaveEventBrandingInput) => Promise<ActionResult<{ slug: string }>>;
export type UploadImage = (form: FormData) => Promise<ActionResult<UploadedImage>>;

/** The banner is cropped to the 1200x630 shape of a link preview (ADR-0006); the logo is square. */
export const BANNER_ASPECT = 1200 / 630;

interface Field {
  kind: Extract<ImageKind, "EVENT_BANNER" | "EVENT_LOGO">;
  label: string;
  noun: string;
  aspect: number;
  /** The key in the save input. */
  key: "bannerImageId" | "logoImageId";
  /** The size the preview shows. */
  size: string;
  hint: string;
  /** The longest side of the cropped picture. A PNG at the default 1600 px can pass the 6 MB request limit, and the logo is stored at 384 px at most. */
  maxOutput?: number;
}

const FIELDS: Record<"banner" | "logo", Field> = {
  banner: {
    kind: "EVENT_BANNER",
    label: "Banner",
    noun: "banner",
    aspect: BANNER_ASPECT,
    key: "bannerImageId",
    size: "sm",
    hint: "Shown across the top of the Event page and its Tournaments' pages, and in link previews. Wide, about 2 to 1.",
  },
  logo: {
    kind: "EVENT_LOGO",
    label: "Logo",
    noun: "logo",
    aspect: 1,
    maxOutput: 768,
    key: "logoImageId",
    size: "sm",
    hint: "Square. Shown next to the Event's name, and in link previews when there's no banner.",
  },
};

/**
 * The Event's banner and logo (events spec §2.2, ADR-0006): pick a picture, crop it to the fixed shape,
 * and it's uploaded and set at once, with the preview showing what's saved. Replace and Remove work
 * the same way. Each saves on its own, apart from the colors below it.
 */
export function BrandingImages({
  eventId,
  slug,
  bannerImageId,
  logoImageId,
  action,
  upload,
}: {
  eventId: string;
  slug: string;
  bannerImageId: string | null;
  logoImageId: string | null;
  action: SaveBranding;
  upload: UploadImage;
}) {
  return (
    <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
      <ImageField field={FIELDS.banner} {...{ eventId, slug, action, upload }} imageId={bannerImageId} />
      <ImageField field={FIELDS.logo} {...{ eventId, slug, action, upload }} imageId={logoImageId} />
    </div>
  );
}

function ImageField({
  field,
  eventId,
  slug,
  imageId,
  action,
  upload,
}: {
  field: Field;
  eventId: string;
  slug: string;
  imageId: string | null;
  action: SaveBranding;
  upload: UploadImage;
}) {
  const inputId = `branding-${field.noun}`;
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  // An uploaded Image whose save failed: Retry saves it again instead of uploading a second copy.
  const uploaded = useRef<string | null>(null);

  const { state, run, retry, saving } = useOperation(
    async (change: { blob: Blob } | { remove: true }): Promise<ActionResult<{ slug: string }>> => {
      let id: string | null = null;
      if ("blob" in change) {
        if (uploaded.current === null) {
          const form = new FormData();
          form.set("kind", field.kind);
          form.set(
            "file",
            new File([change.blob], `${field.noun}.${change.blob.type === "image/png" ? "png" : "jpg"}`, {
              type: change.blob.type,
            }),
          );
          const result = await upload(form);
          if (!result.ok) return result;
          uploaded.current = result.value.id;
        }
        id = uploaded.current;
      }
      const saved = await action({ eventId, currentSlug: slug, [field.key]: id });
      if (saved.ok) uploaded.current = null;
      return saved;
    },
  );

  function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file) return;
    uploaded.current = null;
    setPicked(file);
  }

  return (
    <div className="flex flex-col gap-2" data-testid={`${field.noun}-field`}>
      <p className="text-sm font-medium">{field.label}</p>
      <div
        className={cn(
          "flex items-center justify-center overflow-hidden rounded-md border bg-muted text-sm text-muted-foreground",
          field.aspect === 1 ? "size-28" : "aspect-[1200/630] w-full max-w-md",
        )}
      >
        {imageId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, field.size)}
            alt={`Current ${field.noun}`}
            className="size-full object-cover"
          />
        ) : (
          <span>No {field.noun}</span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{field.hint}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label={`${field.label} file`}
          className="sr-only"
          onChange={choose}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => input.current?.click()}
        >
          {imageId ? `Replace ${field.noun}` : `Upload ${field.noun}`}
        </Button>
        {imageId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => void run({ remove: true })}
          >
            Remove {field.noun}
          </Button>
        )}
      </div>
      <SaveStatus state={state} onRetry={retry} savedLabel={`${field.label} saved`} />
      <ImageCropDialog
        open={picked !== null}
        file={picked}
        aspect={field.aspect}
        maxOutput={field.maxOutput}
        title={`Crop the ${field.noun}`}
        onCancel={() => setPicked(null)}
        onCropped={(blob) => {
          setPicked(null);
          void run({ blob });
        }}
      />
    </div>
  );
}
