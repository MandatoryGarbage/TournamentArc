"use client";

import { registerInput, type MyRegistration } from "@tournamentarc/shared";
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
import { CheckInControl, type CheckInAction } from "../../check-in-control";
import { checkInAction, myRegistrationAction, registerAction } from "../../registration-actions";

export interface RegisterActions {
  load: (input: { tournamentId: string }) => Promise<ActionResult<MyRegistration>>;
  register: (input: {
    tournamentId: string;
    entryName?: string;
  }) => Promise<ActionResult<{ participantId: string; entryName: string }>>;
  checkIn: CheckInAction;
}

const defaultActions: RegisterActions = {
  load: myRegistrationAction,
  register: registerAction,
  checkIn: checkInAction,
};

/** Where "Entered" links to: the Entered section of My Tournaments, where the entry is managed. */
export const ENTERED_HREF = "/#entered";

type Viewer = "loading" | "signed-out" | MyRegistration;

/**
 * The Register control on a standalone Tournament's page while it's in Draft (registration spec
 * §4.1). It's a client component because the page itself renders the same for everyone: who's looking
 * is asked after load, like the header's sign-in button. Open: a Register button, through Discord
 * sign-in when signed out (it returns here), then an Entry Name defaulting to the Player's name.
 * Entered: an Entered badge linking to My Tournaments. Closed: "Registration closed".
 */
export function RegisterPanel({
  tournamentId,
  registrationOpen,
  actions = defaultActions,
}: {
  tournamentId: string;
  registrationOpen: boolean;
  actions?: RegisterActions;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [viewer, setViewer] = useState<Viewer>("loading");
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    let current = true;
    void actions.load({ tournamentId }).then(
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
  }, [actions, tournamentId]);

  if (viewer !== "loading" && viewer !== "signed-out" && viewer.entry) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge>Entered</Badge>
        <CheckInControl
          tournamentId={tournamentId}
          participantId={viewer.entry.participantId}
          name="this Tournament"
          open={viewer.entry.checkInOpen}
          checkedIn={viewer.entry.checkedIn}
          checkIn={actions.checkIn}
          onCheckedIn={() => setViewer({ ...viewer, entry: { ...viewer.entry!, checkedIn: true } })}
        />
        <span className="text-sm text-muted-foreground">
          as <span className="font-medium text-foreground">{viewer.entry.entryName}</span>
        </span>
        <Link href={ENTERED_HREF} className="text-sm underline underline-offset-4">
          Manage your entry
        </Link>
      </div>
    );
  }

  if (!registrationOpen) {
    return <p className="text-sm text-muted-foreground">Registration closed</p>;
  }
  if (viewer === "loading") {
    return (
      <Button type="button" size="sm" disabled className="self-start">
        Register
      </Button>
    );
  }
  if (viewer === "signed-out") {
    // A plain link: /sign-in is a route handler that redirects to Discord.
    return (
      <div className="flex flex-col gap-2">
        <a href={signInHref(pathname)} className={buttonVariants({ size: "sm" }) + " self-start"}>
          Register
        </a>
        <SignInAgreement />
      </div>
    );
  }
  if (!registering) {
    return (
      <Button type="button" size="sm" className="self-start" onClick={() => setRegistering(true)}>
        Register
      </Button>
    );
  }
  return (
    <RegisterForm
      tournamentId={tournamentId}
      defaultName={viewer.playerName}
      register={actions.register}
      onCancel={() => setRegistering(false)}
      onRegistered={(entry) => {
        // Shows the entry at once, then asks again for whether check-in is open for it.
        setViewer({ ...viewer, entry: { ...entry, checkInOpen: false, checkedIn: false } });
        void actions.load({ tournamentId }).then((result) => {
          if (result.ok && result.value.entry) setViewer(result.value);
        });
        router.refresh();
      }}
    />
  );
}

function RegisterForm({
  tournamentId,
  defaultName,
  register,
  onCancel,
  onRegistered,
}: {
  tournamentId: string;
  defaultName: string;
  register: RegisterActions["register"];
  onCancel: () => void;
  onRegistered: (entry: { participantId: string; entryName: string }) => void;
}) {
  const [entryName, setEntryName] = useState(defaultName);
  const inputId = useId();
  const reasonId = useId();
  const { state, run, retry, saving } = useOperation(register, { onSaved: onRegistered });
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [{ what: "an Entry Name", missing: entryName.trim() === "" }],
    schema: registerInput,
    input: { tournamentId, entryName },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || reason) return;
    void run({ tournamentId, entryName });
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-sm flex-col gap-2 rounded-lg border p-3">
      <RequiredNote />
      <Label htmlFor={inputId} required>
        Entry Name
      </Label>
      <Input
        id={inputId}
        required
        value={entryName}
        maxLength={100}
        autoComplete="off"
        autoFocus
        onChange={(e) => setEntryName(e.target.value)}
      />
      <p className="text-sm text-muted-foreground">
        The name you appear under in this Tournament. You can change it until it starts.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={saving || reason !== null} aria-describedby={reasonId}>
          Register
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <SaveStatus state={state} onRetry={retry} savedLabel="Registered" />
      </div>
      <SubmitReason id={reasonId} reason={reason} />
    </form>
  );
}
