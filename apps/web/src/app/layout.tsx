import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/header-account";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import { RealtimeUrlProvider } from "@/lib/live/realtime-url";
import "./globals.css";

// Static, so public pages stay static. The closed beta's noindex (BETA_NOINDEX, ADR-0004) is sent as
// an X-Robots-Tag header by proxy.ts instead.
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
  return (
    // Light and dark follow the system setting through CSS alone (globals.css), so there's no theme provider.
    // suppressHydrationWarning covers only <html>'s own attributes: browser extensions (dark-mode ones like
    // Night Eye, translators) add attributes to it before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <RealtimeUrlProvider url={realtimeUrl}>
          <SiteHeader actions={<HeaderAccount />} />
          {children}
          <Toaster />
        </RealtimeUrlProvider>
      </body>
    </html>
  );
}
