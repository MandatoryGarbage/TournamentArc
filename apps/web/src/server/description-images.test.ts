import { randomUUID } from "node:crypto";
import {
  descriptionImageReferences,
  MAX_DESCRIPTION_IMAGES,
  parseDescriptionImageSrc,
} from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { loadDescriptionImages } from "./description-images";
import { InvalidInputError } from "./errors";
import { createEvent, editEvent } from "./events";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createTitle, createUser, setUpEvent, setUpTournament } from "./testing/fixtures";
import { createTournament, editTournamentSettings } from "./tournaments";

// Images in Event and Tournament descriptions (#238, ADR-0006): the shape of an address, the limit of
// 20 per description, and the sizes pages look up.

const images = (count: number) =>
  Array.from({ length: count }, (_, i) => `![pic ${i}](/img/image${i}/md)`).join("\n\n");

describe("parseDescriptionImageSrc", () => {
  it("accepts exactly /img/<id>/<size> with a size description images have", () => {
    expect(parseDescriptionImageSrc("/img/cmabc123_-X/md")).toEqual({ id: "cmabc123_-X", size: "md" });
  });

  it.each([
    "https://example.com/img/abc/md",
    "//example.com/img/abc/md",
    "/img/abc/md?x=1",
    "/img/abc/md#x",
    "/img/abc/md/",
    "/img/abc/xl",
    "/img/abc",
    "/img//md",
    "/img/../md",
    "/img/a b/md",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "img/abc/md",
    "",
  ])("rejects %s", (src) => {
    expect(parseDescriptionImageSrc(src)).toBeNull();
  });
});

describe("descriptionImageReferences", () => {
  it("finds inline and reference-style images, and not other sites' /img paths", () => {
    const text = [
      "![a](/img/one/md) and ![b](</img/two/md>)",
      "![c][1]",
      "[1]: /img/three/md",
      "![d](https://example.com/img/four/md)",
      "![e][2]",
      "[2]:/img/five/md",
    ].join("\n");
    expect(descriptionImageReferences(text).map((r) => r.id)).toEqual(["one", "two", "three", "five"]);
  });
});

describe("the limit of 20 images in a description", () => {
  it("lets Events and Tournaments save 20 images", async () => {
    const user = await createUser();
    const event = await createEvent(db, user.id, {
      name: "Twenty",
      slug: `event-${randomUUID()}`,
      startDate: "2027-03-13",
      location: "Hall",
      description: images(MAX_DESCRIPTION_IMAGES),
    });
    expect(event.description).toContain("/img/image19/md");
  });

  it("refuses a description with 21 images when creating or editing an Event", async () => {
    const user = await createUser();
    const create = await rejectionOf(
      createEvent(db, user.id, {
        name: "Twenty-one",
        slug: `event-${randomUUID()}`,
        startDate: "2027-03-13",
        location: "Hall",
        description: images(21),
      }),
    );
    expect(create).toBeInstanceOf(InvalidInputError);
    expect((create as InvalidInputError).issues[0]?.message).toMatch(/at most 20 images/);

    const { event, admin } = await setUpEvent();
    const edit = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, description: images(21) }));
    expect(edit).toBeInstanceOf(InvalidInputError);
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).description).toBeNull();
  });

  it("refuses a description with 21 images when creating or editing a Tournament", async () => {
    const title = await createTitle();
    const user = await createUser();
    const create = await rejectionOf(
      createTournament(db, user.id, {
        name: "Twenty-one",
        slug: `t-${randomUUID()}`,
        titleId: title.id,
        format: "SINGLE_ELIMINATION",
        description: images(21),
      }),
    );
    expect(create).toBeInstanceOf(InvalidInputError);

    const { tournament, admin } = await setUpTournament();
    const edit = await rejectionOf(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, description: images(21) }),
    );
    expect(edit).toBeInstanceOf(InvalidInputError);
    expect((edit as InvalidInputError).issues[0]?.message).toMatch(/at most 20 images/);
  });
});

describe("loadDescriptionImages", () => {
  const variants = { md: { key: "k", width: 1200, height: 800, bytes: 10 } };

  it("gives the sizes of the live description images a text refers to", async () => {
    const user = await createUser();
    const live = await db.image.create({ data: { kind: "DESCRIPTION", uploadedById: user.id, variants } });
    const removed = await db.image.create({
      data: { kind: "DESCRIPTION", uploadedById: user.id, variants, removedAt: new Date() },
    });
    const avatar = await db.image.create({ data: { kind: "AVATAR", uploadedById: user.id, variants } });

    const sizes = await loadDescriptionImages(
      db,
      `![a](/img/${live.id}/md) ![b](/img/${removed.id}/md) ![c](/img/${avatar.id}/md) ![d](/img/nope/md)`,
    );

    expect(sizes).toEqual({ [`/img/${live.id}/md`]: { width: 1200, height: 800 } });
  });

  it("is empty for no description or no images", async () => {
    expect(await loadDescriptionImages(db, null)).toEqual({});
    expect(await loadDescriptionImages(db, "Just text")).toEqual({});
  });
});
