import { randomUUID } from "node:crypto";
import { IMAGE_SIZES, MAX_IMAGE_BYTES, imageVariants, type ImageKind } from "@tournamentarc/shared";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvalidInputError, type RuleViolationError } from "./errors";
import { uploadImage } from "./images";
import { imageUploadLimit } from "./image-limit";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser } from "./testing/fixtures";
import { jpegWithGps, png } from "./testing/images";
import { readObject, testStore } from "./testing/storage";

// Uploading an image (ADR-0006): refused before it's stored if it's too big, not really an image or a
// decompression bomb; metadata-free WebP sizes if it passes. Against the local S3 server.

const store = testStore;
const upload = (userId: string, bytes: Uint8Array | Blob, kind: ImageKind = "AVATAR", limit?: number) =>
  uploadImage(
    db,
    userId,
    { kind, file: bytes instanceof Blob ? bytes : new Blob([new Uint8Array(bytes)]) },
    { store, limit },
  );

afterEach(() => vi.unstubAllEnvs());

describe("uploadImage", () => {
  it("stores WebP sizes with no metadata, and no original", async () => {
    const user = await createUser();
    const source = await jpegWithGps();
    // The fixture really carries a location.
    expect((await sharp(source).metadata()).exif).toBeDefined();

    const uploaded = await upload(user.id, source);

    const row = await db.image.findUniqueOrThrow({ where: { id: uploaded.id } });
    expect(row).toMatchObject({ kind: "AVATAR", uploadedById: user.id, removedAt: null });
    const variants = imageVariants.parse(row.variants);
    expect(Object.keys(variants).sort()).toEqual(Object.keys(IMAGE_SIZES.AVATAR).sort());
    expect(uploaded.urls).toEqual({
      sm: `/img/${row.id}/sm`,
      md: `/img/${row.id}/md`,
    });

    for (const [size, spec] of Object.entries(IMAGE_SIZES.AVATAR)) {
      const variant = variants[size]!;
      const bytes = (await readObject(variant.key))!;
      expect(bytes.length).toBe(variant.bytes);
      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe("webp");
      expect([meta.width, meta.height]).toEqual([spec.width, spec.height]);
      expect([variant.width, variant.height]).toEqual([spec.width, spec.height]);
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      // No trace of the GPS or camera strings in the bytes either.
      expect(bytes.includes(Buffer.from("TestCam"))).toBe(false);
      expect(bytes.includes(Buffer.from("GPS"))).toBe(false);
    }
    // Only the sizes are stored: three objects would mean the original was kept.
    expect(Object.keys(variants)).toHaveLength(2);
    expect(Object.values(variants).every((v) => v.key.endsWith(".webp"))).toBe(true);
  });

  it("applies the camera's rotation before dropping it, and keeps a fixed aspect ratio by cropping", async () => {
    const user = await createUser();
    // 300 wide by 100 tall, marked as needing a quarter turn: it's really 100 wide by 300 tall.
    const sideways = await sharp({
      create: { width: 300, height: 100, channels: 3, background: "#336699" },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const uploaded = await upload(user.id, sideways, "DESCRIPTION");

    const row = await db.image.findUniqueOrThrow({ where: { id: uploaded.id } });
    const md = imageVariants.parse(row.variants).md!;
    expect([md.width, md.height]).toEqual([100, 300]);
  });

  it("makes each kind's own sizes, and doesn't enlarge a description image", async () => {
    const user = await createUser();
    const banner = await upload(user.id, await png(2000, 1000), "EVENT_BANNER");
    const description = await upload(user.id, await png(40, 30), "DESCRIPTION");

    const bannerVariants = imageVariants.parse(
      (await db.image.findUniqueOrThrow({ where: { id: banner.id } })).variants,
    );
    expect([bannerVariants.lg!.width, bannerVariants.lg!.height]).toEqual([1200, 630]);
    const descriptionVariants = imageVariants.parse(
      (await db.image.findUniqueOrThrow({ where: { id: description.id } })).variants,
    );
    expect([descriptionVariants.md!.width, descriptionVariants.md!.height]).toEqual([40, 30]);
  });

  it("refuses a renamed non-image", async () => {
    const user = await createUser();
    const file = new File(["#!/bin/sh\necho not an image\n"], "avatar.png", { type: "image/png" });

    await expectRuleViolation(upload(user.id, file), "IMAGE_NOT_SUPPORTED");
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(0);
  });

  it("refuses a real image in a format we don't take", async () => {
    const user = await createUser();
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } })
      .gif()
      .toBuffer();

    await expectRuleViolation(
      upload(user.id, new File([new Uint8Array(gif)], "a.jpg", { type: "image/jpeg" })),
      "IMAGE_NOT_SUPPORTED",
    );
  });

  it("refuses an oversized file before reading it", async () => {
    const user = await createUser();
    // A file that claims to be over 5 MB and would fail the test if anything read it.
    const huge = new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]);
    vi.spyOn(huge, "arrayBuffer").mockRejectedValue(new Error("must not be read"));

    const error = (await rejectionOf(upload(user.id, huge))) as RuleViolationError;

    expect(error.rule).toBe("IMAGE_TOO_LARGE");
    expect(error.message).toMatch(/5 MB/);
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(0);
  });

  it("refuses a decompression bomb", async () => {
    const user = await createUser();
    // 9000×9000 of one colour is 81 megapixels in a file of a few kilobytes.
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#000" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(MAX_IMAGE_BYTES);

    const error = (await rejectionOf(upload(user.id, bomb))) as RuleViolationError;

    expect(error.rule).toBe("IMAGE_TOO_MANY_PIXELS");
    expect(error.message).toMatch(/9000×9000/);
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(0);
  });

  it("refuses an empty upload", async () => {
    const user = await createUser();
    expect(await rejectionOf(upload(user.id, new Blob([])))).toBeInstanceOf(InvalidInputError);
  });

  it("refuses the upload past the limit, saying when to come back, and a site admin isn't limited", async () => {
    const user = await createUser();
    const file = await png();
    const first = await upload(user.id, file, "AVATAR", 2);
    await upload(user.id, file, "AVATAR", 2);
    await db.image.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 20 * 3_600_000) },
    });

    const error = (await rejectionOf(upload(user.id, file, "AVATAR", 2))) as RuleViolationError;
    expect(error.rule).toBe("IMAGE_LIMIT_REACHED");
    expect(error.message).toMatch(/2 images a day/);
    expect(error.message).toMatch(/in about 4 hours, at \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(2);

    // Removed images still count, so removing one doesn't free a slot.
    await db.image.update({ where: { id: first.id }, data: { removedAt: new Date() } });
    await expectRuleViolation(upload(user.id, file, "AVATAR", 2), "IMAGE_LIMIT_REACHED");

    // Once the oldest is 24 hours old, there's room again.
    await db.image.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 24 * 3_600_000 - 1000) },
    });
    await expect(upload(user.id, file, "AVATAR", 2)).resolves.toBeDefined();

    const admin = await createUser("Admin");
    const discordId = randomUUID();
    await db.account.create({ data: { userId: admin.id, providerId: "discord", accountId: discordId } });
    vi.stubEnv("SITE_ADMIN_DISCORD_IDS", discordId);
    for (let i = 0; i < 3; i++) await upload(admin.id, file, "AVATAR", 2);
  });

  it("refuses the 51st upload in 24 hours by default, and IMAGE_UPLOAD_LIMIT_PER_DAY changes the limit", async () => {
    expect(imageUploadLimit({})).toBe(50);
    expect(imageUploadLimit({ IMAGE_UPLOAD_LIMIT_PER_DAY: "7" })).toBe(7);
    expect(imageUploadLimit({ IMAGE_UPLOAD_LIMIT_PER_DAY: "many" })).toBe(50);

    const user = await createUser();
    await db.image.createMany({
      data: Array.from({ length: 50 }, () => ({
        kind: "DESCRIPTION" as const,
        uploadedById: user.id,
        variants: {},
      })),
    });
    await expectRuleViolation(upload(user.id, await png()), "IMAGE_LIMIT_REACHED");
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(50);
  });

  it("can't be taken past the limit by uploads at the same time", async () => {
    const user = await createUser();
    const file = await png();

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => upload(user.id, file, "AVATAR", 2)),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(await db.image.count({ where: { uploadedById: user.id } })).toBe(2);
  });

  it("leaves no objects behind when the Image can't be recorded", async () => {
    const puts: string[] = [];
    const recording = {
      ...store,
      put: async (key: string, body: Uint8Array, type: string) => {
        puts.push(key);
        await store.put(key, body, type);
      },
    };

    // An unknown User breaks the foreign key when the row is created.
    await expect(
      uploadImage(
        db,
        "no-such-user",
        { kind: "AVATAR", file: new Blob([new Uint8Array(await png())]) },
        { store: recording },
      ),
    ).rejects.toThrow();

    expect(puts).toHaveLength(2);
    for (const key of puts) expect(await store.get(key)).toBeNull();
  });
});
