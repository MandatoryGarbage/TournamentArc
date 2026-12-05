import { getDb } from "@/server/db";

// Liveness plus Postgres, for the host's health check. No auth, and always run per request.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().$queryRaw`SELECT 1`;
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Health check: Postgres is unreachable:", error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
