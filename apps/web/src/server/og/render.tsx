import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { isHexColor, readableOn } from "@/lib/events/branding";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  type Card,
  type CardBranding,
  type CardMatch,
  type CardSlot,
} from "@/lib/og/card";
import { findImageKey } from "../images";
import type { Db } from "../operation";
import { getObjectStore } from "../storage";

// Draws a link-preview card (ui-core spec §4 Link previews) with `next/og`. The fonts are files in
// the repo and the Event's images come from the bucket, so a render makes no network request. Nothing
// it draws is stored.

const FONTS_DIR = path.join(process.cwd(), "src", "server", "og", "fonts");

/** The bundled fonts, Noto Sans (OFL): each script's file is a fallback for the glyphs the others lack. */
const FONT_FILES: { file: string; weight: 400 | 700 }[] = [
  ...["latin", "latin-ext", "cyrillic", "cyrillic-ext", "greek", "vietnamese"].flatMap((subset) =>
    ([400, 700] as const).map((weight) => ({ file: `noto-sans-${subset}-${weight}-normal.woff`, weight })),
  ),
  // Kana, punctuation and the most common kanji.
  ...Array.from({ length: 15 }, (_, i) => ({
    file: `noto-sans-jp-${105 + i}-400-normal.woff`,
    weight: 400 as const,
  })),
];

let fonts: Promise<{ name: string; data: Buffer; weight: 400 | 700; style: "normal" }[]> | undefined;
function loadFonts() {
  fonts ??= Promise.all(
    FONT_FILES.map(async ({ file, weight }) => ({
      name: "Noto Sans",
      data: await readFile(path.join(FONTS_DIR, file)),
      weight,
      style: "normal" as const,
    })),
  ).catch((error) => {
    fonts = undefined;
    throw error;
  });
  return fonts;
}

/** An Event image from the bucket as a data URL, re-encoded to what the renderer reads, or `null` if it can't be had. */
async function imageDataUrl(
  db: Db,
  id: string | null,
  size: string,
  format: "png" | "jpeg",
): Promise<string | null> {
  if (!id) return null;
  try {
    const key = await findImageKey(db, id, size);
    const object = key && (await getObjectStore().get(key));
    if (!object) return null;
    const source = Buffer.from(await new Response(object.body).arrayBuffer());
    const data =
      format === "png"
        ? await sharp(source).png().toBuffer()
        : await sharp(source).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
    return `data:image/${format};base64,${data.toString("base64")}`;
  } catch {
    // A missing or broken image is a card without it.
    return null;
  }
}

interface Theme {
  background: string;
  text: string;
  muted: string;
  panel: string;
  accent: string;
  accentText: string;
}

const DEFAULT_BACKGROUND = "#0b0b0f";
// TournamentArc's own accent, for a card that isn't an Event's.
const DEFAULT_ACCENT = "#a78bfa";

function themeOf(branding: CardBranding | null): Theme {
  const main = branding && isHexColor(branding.mainColor) ? branding.mainColor : null;
  const background = main ?? DEFAULT_BACKGROUND;
  const text = readableOn(background);
  const light = text === "#ffffff";
  const accent =
    branding && isHexColor(branding.accentColor) ? branding.accentColor : main ? text : DEFAULT_ACCENT;
  return {
    background,
    text,
    muted: light ? "rgba(255,255,255,0.72)" : "rgba(0,0,0,0.7)",
    panel: light ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.09)",
    accent,
    accentText: readableOn(accent),
  };
}

const ellipsis = {
  display: "block",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
} as const;

function Slot({ slot, theme, width }: { slot: CardSlot; theme: Theme; width: number }) {
  const name = slot.name === null ? "" : slot.dq ? `${slot.name} (DQ)` : slot.name;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        height: 28,
        flexShrink: 0,
        width,
      }}
    >
      <div
        style={{
          ...ellipsis,
          fontSize: 20,
          maxWidth: width - 36,
          fontWeight: slot.won ? 700 : 400,
          opacity:
            slot.name === null || (slot.dq && !slot.won) ? 0.55 : slot.won || slot.score === null ? 1 : 0.8,
        }}
      >
        {name}
      </div>
      <div
        style={{ display: "flex", fontSize: 20, fontWeight: 700, color: slot.won ? theme.text : theme.muted }}
      >
        {slot.score === null ? "" : String(slot.score)}
      </div>
    </div>
  );
}

function MatchBox({ match, theme, width }: { match: CardMatch; theme: Theme; width: number }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width,
        flexShrink: 0,
        padding: "4px 12px",
        borderRadius: 10,
        backgroundColor: theme.panel,
      }}
    >
      <Slot slot={match.a} theme={theme} width={width - 24} />
      <Slot slot={match.b} theme={theme} width={width - 24} />
    </div>
  );
}

function Body({ card, theme }: { card: Card; theme: Theme }) {
  const body = card.body;
  const big = { display: "flex", fontSize: 56, fontWeight: 700 } as const;
  const sub = { display: "flex", fontSize: 40, color: theme.muted } as const;
  switch (body.kind) {
    case "upcoming":
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {body.start && <div style={big}>{body.start}</div>}
          <div
            style={body.start ? sub : big}
          >{`${body.participants} ${body.participants === 1 ? "Participant" : "Participants"}`}</div>
        </div>
      );
    case "stage":
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={big}>{`${body.pools} Pools · ${body.status}`}</div>
          <div
            style={sub}
          >{`${body.participants} ${body.participants === 1 ? "Participant" : "Participants"}`}</div>
        </div>
      );
    case "running":
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14, width: 1104 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {body.stage && (
              <div
                style={{
                  display: "flex",
                  fontSize: 24,
                  fontWeight: 700,
                  padding: "4px 16px",
                  borderRadius: 999,
                  backgroundColor: theme.accent,
                  color: theme.accentText,
                }}
              >
                {body.stage}
              </div>
            )}
            <div style={{ display: "flex", fontSize: 30, fontWeight: 700 }}>
              {`${body.stillIn} of ${body.participants} still in`}
            </div>
          </div>
          {body.recent.length === 0 ? (
            <div style={sub}>No Matches played yet</div>
          ) : (
            body.recent.map((r, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 16 }}>
                <div style={{ display: "flex", width: 190, fontSize: 20, color: theme.muted }}>{r.round}</div>
                <MatchBox match={r} theme={theme} width={560} />
              </div>
            ))
          )}
        </div>
      );
    case "completed":
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, width: 1104 }}>
          {body.podium.map((p) => (
            <div key={p.place} style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  fontSize: 30,
                  fontWeight: 700,
                  backgroundColor: p.place === 1 ? theme.accent : theme.panel,
                  color: p.place === 1 ? theme.accentText : theme.text,
                }}
              >
                {String(p.place)}
              </div>
              <div
                style={{
                  ...ellipsis,
                  fontSize: p.place === 1 ? 44 : 34,
                  fontWeight: p.place === 1 ? 700 : 400,
                  maxWidth: 980,
                }}
              >
                {p.name}
              </div>
            </div>
          ))}
        </div>
      );
    case "standings":
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, width: 1104 }}>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 700, color: theme.muted }}>
            {body.soFar ? "Standings so far" : "Standings"}
          </div>
          {body.rows.map((row) => (
            <div key={row.position} style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  fontSize: 30,
                  fontWeight: 700,
                  flexShrink: 0,
                  backgroundColor: row.position === 1 ? theme.accent : theme.panel,
                  color: row.position === 1 ? theme.accentText : theme.text,
                }}
              >
                {String(row.position)}
              </div>
              <div
                style={{
                  ...ellipsis,
                  fontSize: row.position === 1 ? 40 : 34,
                  fontWeight: row.position === 1 ? 700 : 400,
                  maxWidth: 800,
                  opacity: row.dq ? 0.55 : 1,
                }}
              >
                {row.dq ? `${row.name} (DQ)` : row.name}
              </div>
              <div style={{ display: "flex", marginLeft: "auto", fontSize: 34, color: theme.muted }}>
                {`${row.won}–${row.lost}`}
              </div>
            </div>
          ))}
        </div>
      );
    case "pool": {
      const count = Math.max(body.columns.length, 1);
      const gap = 20;
      const width = Math.floor((1104 - gap * (count - 1)) / count);
      return (
        <div style={{ display: "flex", gap, width: 1104, height: 340 }}>
          {body.columns.map((column, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                flexDirection: "column",
                width,
                justifyContent: "flex-start",
                gap: 8,
              }}
            >
              <div
                style={{ ...ellipsis, fontSize: 20, fontWeight: 700, color: theme.muted, maxWidth: width }}
              >
                {column.round}
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-around",
                  flexGrow: 1,
                }}
              >
                {column.matches.map((m, j) => (
                  <MatchBox key={j} match={m} theme={theme} width={width} />
                ))}
              </div>
            </div>
          ))}
        </div>
      );
    }
  }
}

function CardView({
  card,
  theme,
  banner,
  logo,
}: {
  card: Card;
  theme: Theme;
  banner: string | null;
  logo: string | null;
}) {
  const kicker = card.event ?? "TournamentArc";
  const subtitle = card.context ? `${card.title} · ${card.context}` : card.title;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        backgroundColor: theme.background,
        color: theme.text,
        fontFamily: "Noto Sans",
      }}
    >
      {banner ? (
        // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn by the renderer, not a page
        <img src={banner} width={CARD_WIDTH} height={80} style={{ objectFit: "cover" }} />
      ) : (
        <div style={{ display: "flex", width: CARD_WIDTH, height: 12, backgroundColor: theme.accent }} />
      )}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 24,
          padding: "20px 48px 0 48px",
          width: CARD_WIDTH,
        }}
      >
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn by the renderer, not a page
          <img src={logo} width={104} height={104} style={{ borderRadius: 18 }} />
        )}
        <div style={{ display: "flex", flexDirection: "column", width: logo ? 928 : 1104 }}>
          <div
            style={{
              ...ellipsis,
              fontSize: 24,
              fontWeight: 700,
              color: theme.muted,
              textTransform: "uppercase",
              letterSpacing: 2,
            }}
          >
            {kicker}
          </div>
          <div style={{ ...ellipsis, fontSize: 56, fontWeight: 700, lineHeight: 1.15 }}>{card.name}</div>
          <div style={{ ...ellipsis, fontSize: 28, color: theme.muted }}>{subtitle}</div>
        </div>
      </div>
      <div style={{ display: "flex", flexGrow: 1, padding: "16px 48px 0 48px" }}>
        <Body card={card} theme={theme} />
      </div>
      {card.event ? (
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            padding: "0 48px 24px 48px",
            fontSize: 22,
            color: theme.muted,
          }}
        >
          TournamentArc
        </div>
      ) : (
        <div style={{ display: "flex", height: 24 }} />
      )}
    </div>
  );
}

/** Draws `card`. `headers` go on the response as they are (the route decides the caching). */
export async function renderCard(
  db: Db,
  card: Card,
  branding: CardBranding | null,
  headers: Record<string, string>,
): Promise<ImageResponse> {
  const theme = themeOf(branding);
  const [banner, logo, fontData] = await Promise.all([
    imageDataUrl(db, branding?.bannerImageId ?? null, "sm", "jpeg"),
    imageDataUrl(db, branding?.logoImageId ?? null, "sm", "png"),
    loadFonts(),
  ]);
  // A card that's missing a picture it should have (the bucket was unreachable, say) mustn't be kept for
  // good under this version's address.
  const incomplete = (branding?.bannerImageId && !banner) || (branding?.logoImageId && !logo);
  return new ImageResponse(<CardView card={card} theme={theme} banner={banner} logo={logo} />, {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: fontData,
    headers: incomplete ? { ...headers, "Cache-Control": "public, max-age=300" } : headers,
  });
}
