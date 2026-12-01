// Where sign-in sends a User back to. Pure, so pages, the header and the sign-in route share it.

/** Starts sign-in with Discord. `?returnTo=/a/path` brings the User back there afterwards. */
export const SIGN_IN_PATH = "/sign-in";
/** Signs out. POST only (a plain form works), with an optional `returnTo` field. */
export const SIGN_OUT_PATH = "/sign-out";

const MAX_LENGTH = 2048;
// Paths a User shouldn't land on after signing in: they'd sign in again, or show Better Auth's JSON.
const NO_RETURN_PREFIXES = ["/api/auth", SIGN_IN_PATH, SIGN_OUT_PATH];
// Any base works, as long as nothing a User sends can name it.
const PROBE_ORIGIN = "https://return-path.invalid";

/**
 * `value` if it's a path on this site, such as `/t/weekly/manage?tab=seeds`, otherwise `fallback`.
 * This is the only check between a `returnTo` parameter and a redirect, so it refuses anything a
 * browser could read as another site: absolute URLs, protocol-relative `//host`, backslashes (which
 * browsers treat as slashes), control characters and whitespace (which browsers strip), and paths
 * that normalize to `//host`.
 */
export function safeReturnPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  // Backslashes, ASCII control characters, spaces and DEL.
  if (/[\\\u0000- \u007f]/.test(value)) return fallback;

  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PROBE_ORIGIN || url.pathname.startsWith("//")) return fallback;

  const path = `${url.pathname}${url.search}${url.hash}`;
  const blocked = NO_RETURN_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
  );
  return blocked ? fallback : path;
}

/** The sign-in URL that returns to `returnTo` afterwards, for links and `redirect()`. */
export function signInHref(returnTo?: string): string {
  const path = safeReturnPath(returnTo);
  return path === "/" ? SIGN_IN_PATH : `${SIGN_IN_PATH}?${new URLSearchParams({ returnTo: path })}`;
}
