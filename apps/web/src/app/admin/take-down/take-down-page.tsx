"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import type { TakeDownTarget } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { TakeDown } from "@/components/take-down";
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
import { TAKE_DOWN_ACCEPTS, parseTakeDownTarget } from "@/lib/admin/take-down-target";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { TakeDownLookup, TakeDownMatch } from "@/server/take-down-lookup";

export interface TakeDownPageActions {
  lookUp: (input: TakeDownTarget) => Promise<ActionResult<TakeDownLookup>>;
  tournament: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
  event: (input: { eventId: string }) => Promise<ActionResult<void>>;
  image: (input: { imageId: string }) => Promise<ActionResult<void>>;
}

const KIND_LABELS = {
  AVATAR: "Avatar",
  EVENT_BANNER: "Event banner",
  EVENT_LOGO: "Event logo",
  DESCRIPTION: "Description image",
} as const;

const STATUS_LABELS = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

/** The site admin's Take down page: paste a link or a slug, see what it is, confirm. */
export function TakeDownPage({ actions, origin }: { actions: TakeDownPageActions; origin?: string }) {
  const fieldId = useId();
  const reasonId = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const lookUp = useOperation(actions.lookUp);
  const result = lookUp.state.status === "saved" ? lookUp.state.value : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    setDone(null);
    const target = parseTakeDownTarget(text, origin ?? window.location.origin);
    if (!target) {
      setProblem(TAKE_DOWN_ACCEPTS);
      lookUp.reset();
      return;
    }
    setProblem(null);
    void lookUp.run(target);
  }

  function taken(name: string) {
    setDone(`Taken down: ${name}. It's gone everywhere.`);
    setText("");
    lookUp.reset();
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Take down</h1>
      <p className="text-sm text-muted-foreground">
        Paste a Tournament, Event or Image link, or a Tournament or Event slug, to take it down. It&rsquo;s
        shown first, Published or not.
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-2">
        <RequiredNote />
        <Label htmlFor={fieldId} required>
          Link or slug
        </Label>
        <div className="flex gap-2">
          <Input
            id={fieldId}
            value={text}
            autoComplete="off"
            required
            placeholder="/t/weekly-12, /e/monthly or /img/…/…"
            onChange={(e) => {
              setText(e.target.value);
              setDone(null);
            }}
          />
          <Button type="submit" disabled={lookUp.saving || text.trim() === ""} aria-describedby={reasonId}>
            Look up
          </Button>
        </div>
        <SubmitReason id={reasonId} reason={text.trim() === "" ? "Add a link or slug to continue" : null} />
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </form>

      {done && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {done}
        </p>
      )}
      {lookUp.state.status !== "saved" && <SaveStatus state={lookUp.state} onRetry={lookUp.retry} />}

      {result && result.matches.length === 0 && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {result.gone
            ? "That's already gone: deleted, taken down or removed. There's nothing to take down."
            : "Nothing found for that. Check the link or slug."}
        </p>
      )}
      {result && result.matches.length > 1 && (
        <p className="text-sm text-muted-foreground">
          That slug is both a Tournament and an Event. Pick the one to take down.
        </p>
      )}
      {result?.matches.map((match) => (
        <MatchCard key={`${match.type}-${match.id}`} match={match} actions={actions} onTakenDown={taken} />
      ))}
    </main>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-sm">
      <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

const people = (list: { name: string }[]) => (list.length ? list.map((p) => p.name).join(", ") : "None");

function MatchCard({
  match,
  actions,
  onTakenDown,
}: {
  match: TakeDownMatch;
  actions: TakeDownPageActions;
  onTakenDown: (name: string) => void;
}) {
  if (match.type === "image")
    return <ImageCard match={match} action={actions.image} onTakenDown={onTakenDown} />;
  const isEvent = match.type === "event";
  return (
    <section
      aria-label={`${isEvent ? "Event" : "Tournament"} ${match.name}`}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 className="text-lg font-medium">
        {match.name}{" "}
        <span className="text-sm font-normal text-muted-foreground">{isEvent ? "Event" : "Tournament"}</span>
      </h2>
      <dl className="flex flex-col gap-1">
        {match.type === "tournament" ? (
          <>
            <Fact label="Title">{match.title}</Fact>
            <Fact label="State">{match.published ? "Published" : "Unpublished"}</Fact>
            <Fact label="Status">{STATUS_LABELS[match.status]}</Fact>
            <Fact label="Event">{match.event ? match.event.name : "None (standalone)"}</Fact>
            <Fact label="Admins">{people(match.admins)}</Fact>
          </>
        ) : (
          <>
            <Fact label="State">{match.published ? "Published" : "Unpublished"}</Fact>
            <Fact label="Tournaments">
              {match.tournamentCount} (all of them are taken down with the Event)
            </Fact>
            <Fact label="Event Admins">{people(match.admins)}</Fact>
          </>
        )}
        <Fact label="Link">
          <Link href={match.path} className="underline" target="_blank" rel="noreferrer">
            {match.path}
          </Link>
        </Fact>
      </dl>
      <div>
        {match.type === "tournament" ? (
          <TakeDown
            kind="Tournament"
            name={match.name}
            input={{ tournamentId: match.id }}
            action={actions.tournament}
            onTakenDown={() => onTakenDown(match.name)}
          />
        ) : (
          <TakeDown
            kind="Event"
            name={match.name}
            input={{ eventId: match.id }}
            action={actions.event}
            onTakenDown={() => onTakenDown(match.name)}
          />
        )}
      </div>
    </section>
  );
}

function ImageCard({
  match,
  action,
  onTakenDown,
}: {
  match: Extract<TakeDownMatch, { type: "image" }>;
  action: TakeDownPageActions["image"];
  onTakenDown: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => onTakenDown(`the ${KIND_LABELS[match.kind].toLowerCase()}`),
  });
  const busy = saving || state.status === "saved";
  return (
    <section aria-label="Image" className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="text-lg font-medium">{KIND_LABELS[match.kind]}</h2>
      {/* The image itself, at its largest size, from our own /img route. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={match.src}
        alt="The image to take down"
        className="max-h-64 max-w-full self-start rounded border"
      />
      <dl className="flex flex-col gap-1">
        <Fact label="Uploaded by">{match.uploadedBy ?? "A deleted account"}</Fact>
        <Fact label="Uploaded">{new Date(match.uploadedAt).toLocaleString()}</Fact>
        <Fact label="Used as">
          {match.usedBy.length === 0
            ? match.kind === "DESCRIPTION"
              ? "In a description, or nowhere"
              : "Nowhere"
            : match.usedBy.map((use) => `${use.as} of ${use.name}`).join(", ")}
        </Fact>
      </dl>
      <div>
        <Button type="button" variant="destructive" size="sm" onClick={() => setOpen(true)}>
          Take down image
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take down this image?</DialogTitle>
            <DialogDescription>
              The /img link stops working at once. Nobody is told, and there&rsquo;s no way to undo it here:
              it&rsquo;s undone in the database.
            </DialogDescription>
          </DialogHeader>
          <SaveStatus state={state} onRetry={retry} savedLabel="Taken down" />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void run({ imageId: match.id })}
            >
              Take down this image
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
