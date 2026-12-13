import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { avatarSrc } from "@tournamentarc/shared";
import { signInHref } from "@/lib/auth/return-path";
import { getCurrentUser } from "@/server/auth";
import { uploadImageAction } from "../image-actions";
import { removeAvatarAction, setAvatarAction } from "./actions";
import { AvatarSection } from "./avatar-section";

export const metadata: Metadata = { title: "Your account" };

// `/account`: the signed-in User's own settings, for now their avatar (ADR-0006). Signed out goes to
// Discord sign-in and comes back here.
export default async function AccountPage() {
  const user = await getCurrentUser();
  if (!user) redirect(signInHref("/account"));

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Your account</h1>
      <p className="text-sm text-muted-foreground">Signed in as {user.name} with Discord.</p>
      <AvatarSection
        name={user.name}
        src={avatarSrc(user, "md")}
        hasCustom={user.avatarImageId !== null}
        actions={{ upload: uploadImageAction, set: setAvatarAction, remove: removeAvatarAction }}
      />
    </main>
  );
}
