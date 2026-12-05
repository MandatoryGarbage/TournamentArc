"use client";

import { createContext, useContext, type ReactNode } from "react";

// The realtime service's address is the server's `REALTIME_URL`, read when a page is rendered (not
// when the app is built), so one image can serve any environment. The root layout reads it and
// hands it to client components through this context.

const RealtimeUrlContext = createContext<string | undefined>(undefined);

export function RealtimeUrlProvider({ url, children }: { url?: string; children: ReactNode }) {
  return <RealtimeUrlContext.Provider value={url}>{children}</RealtimeUrlContext.Provider>;
}

/** The configured realtime address, or undefined to use the default. */
export function useRealtimeUrl(): string | undefined {
  return useContext(RealtimeUrlContext);
}
