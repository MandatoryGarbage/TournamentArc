"use client";

import { registerForEventInput, type MyEventRegistration } from "@tournamentarc/shared";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { SignInAgreement } from "@/components/site-footer";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import { signInHref } from "@/lib/auth/return-path";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { myEventRegistrationAction, registerForEventAction } from "../../registration-actions";

export interface EventRegisterActions {
  load: (input: { eventId: string }) => Promise<ActionResult<MyEventRegistration>>;
  register: (input: {
    eventId: string;
    entries: { tournamentId: string; entryName?: string }[];
  }) => Promise<ActionResult<{ entries: MyEventRegistration["entries"] }>>;
}

const defaultActions: EventRegisterActions = {
  load: myEventRegistrationAction,
  register: registerForEventAction,
};

/** Where "manage your entry" links to: the Entered section of My Tournaments. */
const ENTERED_HREF = "/#entered";

type Viewer = "loading" | "signed-out" | MyEventRegistration;

/**
 * The Register section of the Event page (registration spec §4.2), shown while the Event's
 * registration is open. `tournaments` are the Event's Published Tournaments still in Draft. A
 * signed-in Player ticks the ones they want and gives each an Entry Name (their Player's name to
 * start). Coming back, the ones they've entered show as such, and the rest can still be ticked.
 * It's a client component because the page renders the same for everyone: who's looking is asked
 * after load, like the header's sign-in button.
 */
export function EventRegisterSection({
  eventId,
  tournaments,
  actions = defaultActions,
}: {
  eventId: string;
  tournaments: { tournamentId: string; name: string }[];
  actions?: EventRegisterActions;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [viewer, setViewer] = useState<Viewer>("loading");

  useEffect(() => {
    let current = true;
    void actions.load({ eventId }).then(
      (result) => {
        if (current) setViewer(result.ok ? result.value : "signed-out");
      },
      () => {
        if (current) setViewer("signed-out");
      },
    );
    return () => {
      current = false;
    };
  }, [actions, eventId]);

  return (
    <section aria-labelledby="event-register-heading" className="flex flex-col gap-3">
      <h2 id="event-register-heading" className="text-lg font-semibold text-event-accent">
        Register
      </h2>
      {tournaments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Tournaments are open for registration.</p>
      ) : viewer === "signed-out" ? (
        // A plain link: /sign-in is a route handler that redirects to Discord.
        <>
          <a href={signInHref(pathname)} className={buttonVariants({ size: "sm" }) + " self-start"}>
            Sign in to register
          </a>
          <SignInAgreement />
        </>
      ) : viewer === "loading" ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <RegisterForm
          eventId={eventId}
          tournaments={tournaments}
          viewer={viewer}
          register={actions.register}
          onRegistered={(entries) => {
            setViewer({ ...viewer, entries: [...viewer.entries, ...entries] });
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

function RegisterForm({
  eventId,
  tournaments,
  viewer,
  register,
  onRegistered,
}: {
  eventId: string;
  tournaments: { tournamentId: string; name: string }[];
  viewer: MyEventRegistration;
  register: EventRegisterActions["register"];
  onRegistered: (entries: MyEventRegistration["entries"]) => void;
}) {
  // The ticked Tournaments and the Entry Name typed for each (the Player's name until changed).
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const { state, run, retry, saving } = useOperation(register, {
    onSaved: ({ entries }) => {
      setTicked(new Set());
      onRegistered(entries);
    },
  });

  const entered = new Map(viewer.entries.map((e) => [e.tournamentId, e]));
  const nameFor = (id: string) => names[id] ?? viewer.playerName;
  const picks = tournaments.filter((t) => ticked.has(t.tournamentId));
  const reasonId = useId();
  // The same rule the server enforces: the shared schema.
  const reason =
    picks.length === 0
      ? "Tick a Tournament to continue"
      : submitBlocker({
          required: [
            {
              what: "an Entry Name for each ticked Tournament",
              missing: picks.some((t) => nameFor(t.tournamentId).trim() === ""),
            },
          ],
          schema: registerForEventInput,
          input: {
            eventId,
            entries: picks.map((t) => ({ tournamentId: t.tournamentId, entryName: nameFor(t.tournamentId) })),
          },
        });

  function toggle(id: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || reason) return;
    void run({
      eventId,
      entries: picks.map((t) => ({ tournamentId: t.tournamentId, entryName: nameFor(t.tournamentId) })),
    });
  }

  const open = tournaments.filter((t) => !entered.has(t.tournamentId));

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-3">
      {picks.length > 0 && <RequiredNote />}
      <p className="text-sm text-muted-foreground">
        Tick the Tournaments you want to enter. Each Entry Name is the name you appear under there, and you
        can change it until the Tournament starts.
      </p>
      <ul className="divide-y rounded-lg border">
        {tournaments.map((t) => {
          const entry = entered.get(t.tournamentId);
          const isTicked = ticked.has(t.tournamentId);
          return (
            <li key={t.tournamentId} className="flex flex-col gap-2 px-3 py-3">
              {entry ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{t.name}</span>
                  <Badge>Entered</Badge>
                  <span className="text-sm text-muted-foreground">
                    as <span className="font-medium text-foreground">{entry.entryName}</span>
                  </span>
                </div>
              ) : (
                <>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={isTicked}
                      disabled={saving}
                      onChange={() => toggle(t.tournamentId)}
                    />
                    <span className="break-words">{t.name}</span>
                  </label>
                  {isTicked && (
                    <div className="flex flex-col gap-1 pl-6">
                      <Label
                        htmlFor={`entry-name-${t.tournamentId}`}
                        required
                        className="font-normal text-muted-foreground"
                      >
                        Entry Name for {t.name}
                      </Label>
                      <Input
                        id={`entry-name-${t.tournamentId}`}
                        required
                        value={nameFor(t.tournamentId)}
                        maxLength={100}
                        autoComplete="off"
                        disabled={saving}
                        onChange={(e) =>
                          setNames((current) => ({ ...current, [t.tournamentId]: e.target.value }))
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {open.length > 0 && (
          <Button type="submit" size="sm" disabled={saving || reason !== null} aria-describedby={reasonId}>
            {picks.length > 1 ? `Register for ${picks.length} Tournaments` : "Register"}
          </Button>
        )}
        {viewer.entries.length > 0 && (
          <Link href={ENTERED_HREF} className="text-sm underline underline-offset-4">
            Manage your entries
          </Link>
        )}
        <SaveStatus state={state} onRetry={retry} savedLabel="Registered" />
      </div>
      {open.length > 0 && <SubmitReason id={reasonId} reason={reason} />}
    </form>
  );
}
