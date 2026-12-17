"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { UploadedImage } from "@tournamentarc/shared";
import { ImageCropDialog } from "@/components/images/image-crop-dialog";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { uploadImageFile } from "@/lib/images/upload";
import { AVATAR_CHANGED_EVENT } from "@/lib/avatar-changed";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

/** What the section calls on the server. Passed in so tests can fake them. */
export interface AvatarActions {
  upload: (form: FormData) => Promise<ActionResult<UploadedImage>>;
  set: (input: { imageId: string }) => Promise<ActionResult<void>>;
  remove: () => Promise<ActionResult<void>>;
}

const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * Upload, replace and remove the signed-in User's avatar (ADR-0006). Choosing a file opens the crop
 * (square), then the cropped picture is uploaded and made the avatar. `src` is the picture shown now:
 * the custom one, or the Discord one.
 */
export function AvatarSection({
  name,
  src,
  hasCustom,
  actions,
}: {
  name: string;
  src: string | null;
  hasCustom: boolean;
  actions: AvatarActions;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);

  function changed() {
    window.dispatchEvent(new Event(AVATAR_CHANGED_EVENT));
    router.refresh();
  }

  const save = useOperation(
    async (blob: Blob) => {
      const uploaded = await uploadImageFile(
        actions.upload,
        "AVATAR",
        blob,
        blob.type === "image/png" ? "avatar.png" : "avatar.jpg",
      );
      if (!uploaded.ok) return uploaded;
      return actions.set({ imageId: uploaded.value.id });
    },
    { onSaved: changed },
  );
  const remove = useOperation(() => actions.remove(), { onSaved: changed });
  const busy = save.saving || remove.saving;
  // Whichever last ran says how it went.
  const [last, setLast] = useState<"save" | "remove">("save");

  return (
    <section aria-labelledby="avatar-heading" className="flex flex-col gap-3">
      <h2 id="avatar-heading" className="text-base font-semibold">
        Avatar
      </h2>
      <div className="flex items-center gap-4">
        {src ? (
          // Our own /img URL or a Discord one: next/image would need Discord's CDN in the config.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="Your avatar" className="size-24 rounded-full object-cover" />
        ) : (
          <span
            role="img"
            aria-label="Your avatar"
            className="flex size-24 items-center justify-center rounded-full bg-muted text-3xl font-medium text-muted-foreground"
          >
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {hasCustom
              ? "Your own picture. Remove it to go back to your Discord avatar."
              : "Your Discord avatar. Upload a picture to use your own instead."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => input.current?.click()}>
              {hasCustom ? "Replace picture" : "Upload a picture"}
            </Button>
            {hasCustom && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setLast("remove");
                  void remove.run(undefined);
                }}
              >
                Remove picture
              </Button>
            )}
          </div>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        aria-label="Choose a picture"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          // Choosing the same file again should open the crop again.
          event.target.value = "";
          if (file) setChosen(file);
        }}
      />
      {last === "save" ? (
        <SaveStatus state={save.state} onRetry={save.retry} savedLabel="Avatar saved" />
      ) : (
        <SaveStatus state={remove.state} onRetry={remove.retry} savedLabel="Picture removed" />
      )}
      <p className="text-xs text-muted-foreground">
        JPEG, PNG or WebP. The picture is cropped to a square here, and its metadata (such as where a photo
        was taken) is stripped when it&apos;s uploaded.
      </p>
      <ImageCropDialog
        open={chosen !== null}
        file={chosen}
        aspect={1}
        maxOutput={512}
        title="Crop your avatar"
        onCancel={() => setChosen(null)}
        onCropped={(blob) => {
          setChosen(null);
          setLast("save");
          void save.run(blob);
        }}
      />
    </section>
  );
}
