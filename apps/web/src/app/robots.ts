import type { MetadataRoute } from "next";
import { betaNoindex } from "@/lib/beta";

// Read per request so BETA_NOINDEX is a run-time setting, not baked in at build.
export const dynamic = "force-dynamic";

/** During the closed beta (BETA_NOINDEX) crawlers are told to stay away from everything. */
export default function robots(): MetadataRoute.Robots {
  return betaNoindex()
    ? { rules: { userAgent: "*", disallow: "/" } }
    : { rules: { userAgent: "*", allow: "/" } };
}
