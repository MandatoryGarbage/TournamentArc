import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/header-account";
import { SentryBrowser } from "@/components/sentry-browser";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import { RealtimeUrlProvider } from "@/lib/live/realtime-url";
import { readSentryConfig } from "@/lib/sentry/config";
import "./globals.css";

// The closed beta's noindex (BETA_NOINDEX, ADR-0004) isn't set here: proxy.ts sends it as an
// X-Robots-Tag header, read per request.
export const metadata: Metadata = {
  title: "TournamentArc",
  description: "Run bracketed competitions with live-updating brackets.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // REALTIME_URL is read per request, not at build time, so one image serves every environment.
  // Awaiting connection() keeps the layout (and so every page) from being prerendered with the
  // build machine's value.
  await connection();
  const realtimeUrl = process.env.REALTIME_URL;
  // The browser gets Sentry's settings the same way. Undefined (no SENTRY_DSN) loads nothing.
  const sentry = readSentryConfig();
  return (
    // Light and dark follow the system setting through CSS alone (globals.css), so there's no theme provider.
    // suppressHydrationWarning covers only <html>'s own attributes: browser extensions (dark-mode ones like
    // Night Eye, translators) add attributes to it before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col antialiased">
        {sentry && <SentryBrowser config={sentry} />}
        <RealtimeUrlProvider url={realtimeUrl}>
          <SiteHeader actions={<HeaderAccount />} />
          {/* Grows so the footer sits at the bottom of short pages. */}
          <div className="flex-1">{children}</div>
          <SiteFooter />
          <Toaster />
        </RealtimeUrlProvider>
      </body>
    </html>
  );
}
