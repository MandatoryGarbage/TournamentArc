import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { homePageData } from "@/server/home-page";
import { HomeView } from "./home-view";

// Home (ui-core spec §4). It reads the session, so it renders on each request; the rest of the
// app is unaffected.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  const data = await homePageData(getDb(), user?.id ?? null);
  return <HomeView {...data} />;
}
