import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/img/[id]/[size]/route";
import { uploadImage } from "./images";
import { db } from "./testing/db";
import { createUser } from "./testing/fixtures";
import { png } from "./testing/images";
import { testStore } from "./testing/storage";
import { takeDownImage } from "./take-down";

// `/img/<id>/<size>` (ADR-0006): the route handler called as Next calls it, against the test database
// and the local S3 server.

vi.mock("@/server/db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});
vi.mock("@/server/storage", async () => {
  const { testStore } = await import("./testing/storage");
  return { getObjectStore: () => testStore };
});

afterEach(() => vi.unstubAllEnvs());

const get = (id: string, size: string) =>
  GET(new Request(`http://localhost/img/${id}/${size}`), { params: Promise.resolve({ id, size }) });

async function uploaded() {
  const user = await createUser();
  const image = await uploadImage(
    db,
    user.id,
    { kind: "AVATAR", file: new Blob([new Uint8Array(await png(300, 300))]) },
    { store: testStore },
  );
  return { user, image };
}

describe("GET /img/<id>/<size>", () => {
  it("serves a size as WebP, cached as immutable", async () => {
    const { image } = await uploaded();

    const response = await get(image.id, "md");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.subarray(0, 4).toString()).toBe("RIFF");
    expect(body.subarray(8, 12).toString()).toBe("WEBP");
    expect(response.headers.get("Content-Length")).toBe(String(body.length));
  });

  it("is a 404 for an unknown Image, an unknown size, and a size of another kind", async () => {
    const { image } = await uploaded();

    expect((await get("nope", "md")).status).toBe(404);
    expect((await get(image.id, "xl")).status).toBe(404);
    expect((await get(image.id, "constructor")).status).toBe(404);
  });

  it("is a 404 for a removed Image, and for one a site admin took down", async () => {
    const removed = await uploaded();
    const takenDown = await uploaded();
    const admin = await createUser("Admin");
    await db.account.create({
      data: { userId: admin.id, providerId: "discord", accountId: `d-${admin.id}` },
    });
    vi.stubEnv("SITE_ADMIN_DISCORD_IDS", `d-${admin.id}`);

    await db.image.update({ where: { id: removed.image.id }, data: { removedAt: new Date() } });
    await takeDownImage(db, admin.id, { imageId: takenDown.image.id });

    for (const { image } of [removed, takenDown]) {
      const response = await get(image.id, "md");
      expect(response.status).toBe(404);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("is a 404 when the object has gone from the bucket", async () => {
    const { image } = await uploaded();
    const row = await db.image.findUniqueOrThrow({ where: { id: image.id } });
    const key = (row.variants as { md: { key: string } }).md.key;
    await testStore.delete([key]);

    expect((await get(image.id, "md")).status).toBe(404);
  });
});
