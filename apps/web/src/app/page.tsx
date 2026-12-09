import { getCurrentUser } from "@/server/auth";
import { authEnvFromProcess } from "@/server/auth/config";
import { getDb } from "@/server/db";
import { homePageData } from "@/server/home-page";
import { HomeView } from "./home-view";

// Home (ui-core spec §4). It reads the session, so it renders on each request; the rest of the
// app is unaffected. Rendering on each request also means the notice follows BETA_ALLOWED_DISCORD_IDS
// as soon as it is set or unset, with no rebuild.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  const data = await homePageData(getDb(), user?.id ?? null);
  const signUpClosed = authEnvFromProcess().betaAllowedDiscordIds !== undefined;
  return <HomeView {...data} signUpClosed={signUpClosed} />;
}
