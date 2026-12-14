import { cardResponse } from "@/server/og/handler";

// The link-preview card for a public Tournament, Stage or Pool page (ui-core spec §4 Link previews): `/og/t/<tournament>[/<stage>[/<pool>]]`. See server/og/handler.ts.
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return cardResponse(request, path, false);
}
