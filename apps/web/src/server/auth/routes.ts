import { safeReturnPath } from "@/lib/auth/return-path";
import { SIGN_IN_ERROR_PATH, requestOrigin, type Auth, type AuthEnv } from "./config";

// The sign-in and sign-out routes (app/sign-in, app/sign-out). Both hand the work to Better Auth's
// own endpoints under /api/auth and turn its answer into a redirect, so links and plain forms work
// without client-side JavaScript.

/**
 * GET /sign-in?returnTo=/path: sends the browser to Discord. After Discord, Better Auth's callback
 * (/api/auth/callback/discord) creates or finds the User, sets the session cookie and redirects to
 * `returnTo`, or to `/` if it isn't a path on this site.
 */
export async function handleSignIn(auth: Auth, env: AuthEnv, request: Request): Promise<Response> {
  if (!env.discord) {
    return text(503, "Signing in with Discord isn't set up on this server yet.");
  }
  const returnTo = safeReturnPath(new URL(request.url).searchParams.get("returnTo"));
  // Discord sends the browser back to this origin, so a phone on the LAN IP stays on it.
  const origin = requestOrigin(env, request);

  const response = await auth.handler(
    new Request(new URL("/api/auth/sign-in/social", origin), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        cookie: request.headers.get("cookie") ?? "",
      },
      body: JSON.stringify({
        provider: "discord",
        callbackURL: returnTo,
        errorCallbackURL: SIGN_IN_ERROR_PATH,
      }),
    }),
  );
  const body: unknown = await response.json().catch(() => null);
  const url = body && typeof body === "object" && "url" in body ? body.url : undefined;
  if (!response.ok || typeof url !== "string") {
    console.error("Couldn't start signing in with Discord", response.status, body);
    return text(502, "Couldn't start signing in with Discord. Try again.");
  }
  return redirect(302, url, response.headers);
}

/**
 * POST /sign-out (form field `returnTo` optional): ends the session, clears the cookie and redirects
 * to `returnTo` or `/`. Better Auth rejects a request whose Origin isn't this site, so another site
 * can't sign a User out.
 */
export async function handleSignOut(auth: Auth, env: AuthEnv, request: Request): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const returnTo = safeReturnPath(form?.get("returnTo"));

  const response = await auth.handler(
    new Request(new URL("/api/auth/sign-out", requestOrigin(env, request)), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: request.headers.get("origin") ?? "",
        cookie: request.headers.get("cookie") ?? "",
      },
      body: "{}",
    }),
  );
  if (response.status === 403) return text(403, "Sign out from TournamentArc itself.");
  // Anything else (including having no session to end) leaves the browser signed out.
  return redirect(303, returnTo, response.headers);
}

function text(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** A redirect carrying the cookies Better Auth set (OAuth state on sign-in, the cleared session on sign-out). */
function redirect(status: 302 | 303, location: string, from: Headers): Response {
  const response = new Response(null, { status, headers: { location } });
  for (const cookie of from.getSetCookie()) response.headers.append("set-cookie", cookie);
  return response;
}
