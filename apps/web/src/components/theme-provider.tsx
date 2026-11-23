"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ReactNode } from "react";

/**
 * Light and dark, following the system setting (spec §4 Theme). next-themes puts the `dark` class on
 * <html> from `prefers-color-scheme`, before the first paint and whenever the setting changes. There's
 * no theme toggle in v1: `defaultTheme="system"` is the only theme, and nothing calls `setTheme`.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </NextThemesProvider>
  );
}
