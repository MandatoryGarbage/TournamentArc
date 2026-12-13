import { imageUrl } from "@tournamentarc/shared";
import { cn } from "@/lib/utils";

// An Event's banner and logo on its public pages (events spec §2.2, ADR-0006). Plain `<img>`s of our
// own `/img/<id>/<size>` route: the WebP is already sized, so there's nothing for next/image to do.

/**
 * The Event's logo, square, next to its name. `sm` (96 px) is sharp up to 48 px on a 2x screen.
 * Decorative: the name beside it says the same, so it has no alt text.
 */
export function EventLogo({ imageId, className }: { imageId: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageUrl(imageId, "sm")}
      alt=""
      width={96}
      height={96}
      data-event-logo=""
      className={cn("size-10 shrink-0 rounded-md border bg-muted object-cover", className)}
    />
  );
}

/**
 * The Event's banner across the top of a page, at the 1200x630 shape it was cropped to. On a wide
 * screen the height is capped, so it doesn't push the page down, and the middle of it shows. Decorative.
 */
export function EventBanner({ imageId, className }: { imageId: string; className?: string }) {
  return (
    <div className={cn("mx-auto w-full max-w-5xl px-4 pt-4 sm:pt-6", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageUrl(imageId, "lg")}
        alt=""
        width={1200}
        height={630}
        data-event-banner=""
        className="aspect-[1200/630] max-h-72 w-full rounded-lg border bg-muted object-cover"
      />
    </div>
  );
}
