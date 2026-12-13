"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { avatarSrc } from "@tournamentarc/shared";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AVATAR_CHANGED_EVENT } from "@/lib/avatar-changed";
import { useUnsent } from "@/lib/offline/unsent";
import { SIGN_OUT_PATH, signInHref } from "@/lib/auth/return-path";

// Sign in and sign out, in the header's `actions` slot (ui-core spec §3). Who's signed in is fetched
// in the browser, so public pages stay static and render the same for everyone. The server HTML
// shows Sign in, so the button is there even if the page's JavaScript never runs or the lookup hangs;
// a signed-in User sees it swap for their avatar once the session loads.

/** The signed-in User as the header shows them. `image` is the picture to show: the custom avatar or the Discord one. */
export interface HeaderUser {
  name: string;
  image: string | null;
}

// Better Auth's session endpoint: `{ user, session }` when signed in, `null` when not.
const SESSION_URL = "/api/auth/get-session";

async function fetchHeaderUser(): Promise<HeaderUser | null> {
  try {
    const response = await fetch(SESSION_URL, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      user?: { name: string; image?: string | null; avatarImageId?: string | null };
    } | null;
    return body?.user ? { name: body.user.name, image: avatarSrc(body.user, "sm") } : null;
  } catch {
    return null;
  }
}

/** The header's sign-in / sign-out controls for whoever is signed in. */
export function HeaderAccount() {
  const pathname = usePathname();
  // Signed out until the session says otherwise.
  const [user, setUser] = useState<HeaderUser | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      void fetchHeaderUser().then((found) => {
        if (live) setUser(found);
      });
    load();
    // The account page changes the avatar without reloading the header.
    window.addEventListener(AVATAR_CHANGED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(AVATAR_CHANGED_EVENT, load);
    };
  }, []);

  return <AccountActions user={user} pathname={pathname} />;
}

/**
 * Where signing out from `pathname` lands: the same page, except that the staff area would only ask
 * to sign in again, so from `/t/{tournament}/manage/*`, `/e/{event}/{tournament}/manage/*` or `/e/{event}/manage` it's the public page above it.
 */
export function signOutReturnPath(pathname: string): string {
  const manage = /^(\/t\/[^/]+|\/e\/[^/]+(?:\/[^/]+)?)\/manage(\/|$)/.exec(pathname);
  return manage ? manage[1]! : pathname;
}

/**
 * The controls themselves. `user` is null when signed out or not yet known. Both states are `h-8`
 * and sit at the header's right edge, so swapping one for the other doesn't move the header.
 */
export function AccountActions({ user, pathname }: { user: HeaderUser | null; pathname: string }) {
  const unsent = useUnsent();
  const [confirming, setConfirming] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  if (user === null) {
    return (
      <Button asChild size="sm">
        {/* A plain link: /sign-in is a route handler that redirects to Discord. */}
        <a href={signInHref(pathname)}>Sign in</a>
      </Button>
    );
  }

  return (
    <>
      <Link
        href="/account"
        title="Your account"
        aria-label={`Your account, ${user.name}`}
        className="flex items-center gap-2 rounded-md text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {user.image ? (
          // A custom avatar from /img or a Discord one: next/image would need Discord's CDN in the config for a 32px picture.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.image} alt="" className="size-7 rounded-full" />
        ) : (
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
          >
            {user.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="hidden max-w-40 truncate sm:inline">{user.name}</span>
      </Link>
      <form
        ref={form}
        method="post"
        action={SIGN_OUT_PATH}
        onSubmit={(event) => {
          // Reports waiting on this device: ask first (ui-core §6.9). They stay stored either way.
          if (unsent.count > 0 && !confirming) {
            event.preventDefault();
            setConfirming(true);
          }
        }}
      >
        <input type="hidden" name="returnTo" value={signOutReturnPath(pathname)} />
        <Button type="submit" variant="ghost" size="sm">
          Sign out
        </Button>
      </form>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sign out with reports not sent?</DialogTitle>
            <DialogDescription>
              {unsent.count === 1 ? "1 report not sent" : `${unsent.count} reports not sent`}. They&apos;ll be
              kept on this device for {unsent.ownerName}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Stay signed in
            </Button>
            <Button
              onClick={() => {
                // `confirming` is still true, so the submit handler lets it through.
                form.current?.requestSubmit();
              }}
            >
              Sign out
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
