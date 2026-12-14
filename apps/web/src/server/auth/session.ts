import { headers } from "next/headers";
import { cache } from "react";
import { SignedOutError } from "../errors";
import type { Auth } from "./config";
import { getAuth } from "./instance";

/** The signed-in User, as pages and Server Actions see them. `id` is the `actingUserId` operations take. */
export interface SignedInUser {
  id: string;
  name: string;
  email: string;
  /** Discord avatar URL. */
  image: string | null;
  /** The custom avatar (ADR-0006). It wins over `image`: show `avatarSrc(user, size)`. */
  avatarImageId: string | null;
}

/** The User whose session cookie is in `requestHeaders`, or null if there's none or it has expired. */
export async function userFromHeaders(auth: Auth, requestHeaders: Headers): Promise<SignedInUser | null> {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { id, name, email, image, avatarImageId } = session.user;
  return { id, name, email, image: image ?? null, avatarImageId: avatarImageId ?? null };
}

/**
 * The signed-in User, or null when signed out. For Server Components (pages, layouts) and route
 * handlers. Looked up once per request however many components ask.
 *
 * Reading the session makes the page dynamic, so only call it where the page depends on who's
 * looking. Public pages must render signed out.
 *
 * ```ts
 * const user = await getCurrentUser();
 * if (!user) redirect(signInHref(`/t/${slug}/manage`));
 * ```
 */
export const getCurrentUser = cache(async (): Promise<SignedInUser | null> => {
  const requestHeaders = await headers();
  return userFromHeaders(getAuth(), requestHeaders);
});

/**
 * The signed-in User, or a SignedOutError. For Server Actions, inside `runOperation`, which returns
 * it to the client as `{ kind: "SignedOutError" }`:
 *
 * ```ts
 * return runOperation(async () => {
 *   const user = await requireUser();
 *   return callMatch(getDb(), user.id, input);
 * });
 * ```
 */
export async function requireUser(): Promise<SignedInUser> {
  const user = await getCurrentUser();
  if (!user) throw new SignedOutError();
  return user;
}
