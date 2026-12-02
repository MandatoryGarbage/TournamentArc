import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/header-account";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Light and dark follow the system setting through CSS alone (globals.css), so there's no theme provider.
    <html lang="en">
      <body className="min-h-screen antialiased">
        <SiteHeader actions={<HeaderAccount />} />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
