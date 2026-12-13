import { cardResponse } from "@/server/og/handler";

// The link-preview card for a public page of a Tournament in an Event: `/og/e/<event>/<tournament>[/<stage>[/<pool>]]`. See server/og/handler.ts.
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return cardResponse(request, path, true);
}
