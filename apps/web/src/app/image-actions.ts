"use server";

import { IMAGE_KINDS, type ImageKind } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { InvalidInputError } from "@/server/errors";
import { uploadImage } from "@/server/images";
import { getObjectStore } from "@/server/storage";
import { takeDownImage } from "@/server/take-down";

// Server Actions for images (ADR-0006). The features that take an image (avatar, Event banner and
// logo, description images) call `uploadImageAction` from the browser with a FormData holding the
// `kind` and the `file`, and get the new Image's id and URLs back:
//
//   const form = new FormData();
//   form.set("kind", "AVATAR");
//   form.set("file", file);
//   const result = await uploadImageAction(form);   // ActionResult<UploadedImage>
//
// Then they save `result.value.id` where it belongs, in a second operation that checks the User may
// change that. The upload alone changes nothing visible.

export async function uploadImageAction(formData: FormData) {
  return runOperation(async () => {
    const user = await requireUser();
    const kind = formData.get("kind");
    const file = formData.get("file");
    if (typeof kind !== "string" || !IMAGE_KINDS.includes(kind as ImageKind)) {
      throw new InvalidInputError([{ path: ["kind"], message: "Unknown kind of image" }]);
    }
    if (!(file instanceof Blob)) {
      throw new InvalidInputError([{ path: ["file"], message: "Choose an image to upload" }]);
    }
    return uploadImage(getDb(), user.id, { kind: kind as ImageKind, file }, { store: getObjectStore() });
  });
}

/** A site admin's Take down of an Image. The `/img` URL is a 404 from then on. */
export async function takeDownImageAction(input: { imageId: string }) {
  return runOperation(async () => {
    await takeDownImage(getDb(), (await requireUser()).id, input);
  });
}
