import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInHref } from "@/lib/auth/return-path";
import { getCurrentUser } from "@/server/auth";
import { createEventAction } from "./actions";
import { CreateEventForm } from "./create-event-form";

export const metadata: Metadata = { title: "Create an Event" };

// `/new/event`: any signed-in User can create an Event (events spec §2.5). Signed out goes to Discord
// sign-in and comes back here.
export default async function NewEventPage() {
  const user = await getCurrentUser();
  if (!user) redirect(signInHref("/new/event"));

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Create an Event</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        An Event is a collection of Tournaments run together. It starts Unpublished, so only its staff can see
        it until you publish it. You will be its Event Admin.
      </p>
      <CreateEventForm action={createEventAction} />
    </main>
  );
}
