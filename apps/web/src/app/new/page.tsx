import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInHref } from "@/lib/auth/return-path";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { isSiteAdmin, listTitles } from "@/server/titles";
import { createTitleAction, createTournamentAction } from "./actions";
import { CreateTournamentForm } from "./create-tournament-form";

export const metadata: Metadata = { title: "Create a Tournament" };

// `/new`: any signed-in User can create a Tournament (ui-core spec §3, §5.1). Signed out goes to
// Discord sign-in and comes back here.
export default async function NewTournamentPage() {
  const user = await getCurrentUser();
  if (!user) redirect(signInHref("/new"));
  const db = getDb();
  const [titles, canCreateTitle] = await Promise.all([listTitles(db), isSiteAdmin(db, user.id)]);

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Create a Tournament</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        It starts Unpublished, so only its staff can see it until you publish it. You will be its Admin.
      </p>
      <CreateTournamentForm
        titles={titles}
        action={createTournamentAction}
        canCreateTitle={canCreateTitle}
        createTitle={createTitleAction}
      />
    </main>
  );
}
