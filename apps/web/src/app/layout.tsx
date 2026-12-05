import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/header-account";
import { betaNoindex } from "@/lib/beta";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

// Read per request, so BETA_NOINDEX (closed beta, ADR-0004) can change without a rebuild.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "TournamentArc",
    description: "Run bracketed competitions with live-updating brackets.",
    ...(betaNoindex() && { robots: { index: false, follow: false } }),
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Light and dark follow the system setting through CSS alone (globals.css), so there's no theme provider.
    // suppressHydrationWarning covers only <html>'s own attributes: browser extensions (dark-mode ones like
    // Night Eye, translators) add attributes to it before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <SiteHeader actions={<HeaderAccount />} />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
