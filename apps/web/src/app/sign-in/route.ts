import { authEnvFromProcess } from "@/server/auth/config";
import { getAuth } from "@/server/auth/instance";
import { handleSignIn } from "@/server/auth/routes";

// GET /sign-in?returnTo=/path → Discord → back to /path. Build the link with signInHref().
export function GET(request: Request): Promise<Response> {
  return handleSignIn(getAuth(), authEnvFromProcess(), request);
}
