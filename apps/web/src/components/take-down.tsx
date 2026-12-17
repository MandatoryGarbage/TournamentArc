"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

/**
 * Take down (ADR-0005, Moderation), on the public Tournament and Event pages. Only rendered for a site
 * admin. They confirm by typing the name, then land on `/`. `action` is the Server Action, passed in so
 * tests can fake it. With `onTakenDown` (the Take down page) it's just the button, and calls that
 * instead of leaving the page.
 */
export function TakeDown<I>({
  kind,
  input,
  name,
  action,
  onTakenDown,
}: {
  kind: "Tournament" | "Event";
  name: string;
  input: I;
  action: (input: I) => Promise<ActionResult<void>>;
  onTakenDown?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const confirmId = useId();
  const reasonId = useId();
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => (onTakenDown ? onTakenDown() : router.push("/")),
  });
  const matches = typed === name;
  // Stays disabled after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (matches && !busy) void run(input);
  }

  const trigger = (
    <Button type="button" variant="destructive" size="sm" onClick={() => setOpen(true)}>
      Take down {kind}
    </Button>
  );

  return (
    <>
      {onTakenDown ? (
        trigger
      ) : (
        <section aria-label="Site admin" className="mx-auto w-full max-w-5xl px-4 pb-8">
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 p-3">
            <p className="text-sm text-muted-foreground">You&rsquo;re a site admin.</p>
            {trigger}
          </div>
        </section>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setOpen(next);
          if (!next) setTyped("");
        }}
      >
        <DialogContent>
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Take down {name}?</DialogTitle>
              <DialogDescription>
                {kind === "Event"
                  ? "The Event and all its Tournaments disappear everywhere right away, for their staff too. "
                  : "The Tournament disappears everywhere right away, for its staff too. "}
                Nobody is told, and there&rsquo;s no way to undo it here: it&rsquo;s undone in the database.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <RequiredNote />
              <Label htmlFor={confirmId} required>
                Type the {kind}&rsquo;s name to confirm
              </Label>
              <Input
                id={confirmId}
                required
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
            <SaveStatus state={state} onRetry={retry} savedLabel="Taken down" />
            <SubmitReason id={reasonId} reason={matches ? null : "Type the name exactly to continue"} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={!matches || busy}
                aria-describedby={reasonId}
              >
                Take down {kind}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
