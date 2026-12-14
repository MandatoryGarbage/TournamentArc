"use client";

import { imageUrl } from "@tournamentarc/shared";
import { useEffect, useState } from "react";
import { loadImagePixels } from "@/lib/images/load-pixels";
import { suggestColorPairs, type SuggestedPair } from "@/lib/events/suggest-colors";
import { cn } from "@/lib/utils";

/** What the suggestions are read from: the logo if there is one, otherwise the banner (events spec §2.2). */
export interface ColorSource {
  noun: "logo" | "banner";
  imageId: string;
}

export function colorSource(images: {
  logoImageId: string | null;
  bannerImageId: string | null;
}): ColorSource | null {
  if (images.logoImageId) return { noun: "logo", imageId: images.logoImageId };
  if (images.bannerImageId) return { noun: "banner", imageId: images.bannerImageId };
  return null;
}

export type Suggestions =
  | { status: "none" }
  | { status: "loading" }
  | { status: "ready"; source: ColorSource; pairs: SuggestedPair[] };

/**
 * Reads the suggested pairs from the source image, again whenever it changes. An image never changes
 * after upload (a replacement gets a new id), so the id is all that has to be watched. Never throws:
 * an image that can't be read counts as one with no usable colors.
 */
export function useSuggestedPairs(source: ColorSource | null): Suggestions {
  const [done, setDone] = useState<{ imageId: string; pairs: SuggestedPair[] } | null>(null);
  const imageId = source?.imageId ?? null;
  const noun = source?.noun;

  useEffect(() => {
    if (!imageId || !noun) return;
    let current = true;
    // The logo's md and the banner's sm are the biggest ones that are still small downloads.
    loadImagePixels(imageUrl(imageId, noun === "logo" ? "md" : "sm"))
      .then((pixels) => suggestColorPairs(pixels))
      .catch(() => [] as SuggestedPair[])
      .then((pairs) => {
        if (current) setDone({ imageId, pairs });
      });
    return () => {
      current = false;
    };
  }, [imageId, noun]);

  if (!source) return { status: "none" };
  if (done?.imageId !== source.imageId) return { status: "loading" };
  return { status: "ready", source, pairs: done.pairs };
}

/**
 * Suggested main and accent pairs from the Event's logo or banner, as buttons. Picking one only fills
 * the two color fields (through `onPick`): nothing is saved until the Admin saves the colors.
 */
export function SuggestedColors({
  suggestions,
  main,
  accent,
  onPick,
  className,
}: {
  suggestions: Suggestions;
  main: string;
  accent: string;
  onPick: (pair: SuggestedPair) => void;
  className?: string;
}) {
  if (suggestions.status !== "ready") return null;
  const { source, pairs } = suggestions;

  if (pairs.length === 0) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)} data-testid="suggested-colors-note">
        No suggested colors: the {source.noun} has no two clearly different colors besides white, black and
        grey. Pick the colors yourself below.
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-2", className)} data-testid="suggested-colors">
      <p id="suggested-colors-label" className="text-sm font-medium">
        Suggested from your {source.noun}
      </p>
      <ul aria-labelledby="suggested-colors-label" className="flex flex-wrap gap-2">
        {pairs.map((pair) => {
          const applied = main.toLowerCase() === pair.main && accent.toLowerCase() === pair.accent;
          return (
            <li key={`${pair.main}${pair.accent}`}>
              <button
                type="button"
                aria-pressed={applied}
                aria-label={`Use main ${pair.main} and accent ${pair.accent}`}
                onClick={() => onPick(pair)}
                className={cn(
                  "flex flex-col gap-1.5 rounded-md border p-2 text-left text-xs outline-none transition-colors",
                  "hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  applied && "border-foreground",
                )}
              >
                <span className="flex h-8 w-28 overflow-hidden rounded border" aria-hidden>
                  <span className="flex-[2]" style={{ backgroundColor: pair.main }} />
                  <span className="flex-1" style={{ backgroundColor: pair.accent }} />
                </span>
                <span aria-hidden className="font-mono">
                  {pair.main} + {pair.accent}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        Picking one fills the two colors and the preview. Nothing is saved until you save the branding.
      </p>
    </div>
  );
}
