// Closed-beta settings (ADR-0004).

/**
 * Whether pages ask search engines to stay away (`BETA_NOINDEX`). On by default in production, off
 * elsewhere; "true"/"1" and "false"/"0" override either way.
 */
export function betaNoindex(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.BETA_NOINDEX?.trim().toLowerCase();
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return env.NODE_ENV === "production";
}
