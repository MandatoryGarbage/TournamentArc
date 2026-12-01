import { getDb } from "../db";
import { authEnvFromProcess, createAuth, type Auth } from "./config";

// The app's Better Auth instance, created on first use rather than at import, so `next build` works
// without BETTER_AUTH_SECRET, DATABASE_URL or the Discord credentials.

let auth: Auth | undefined;

export function getAuth(): Auth {
  auth ??= createAuth(getDb(), authEnvFromProcess());
  return auth;
}
