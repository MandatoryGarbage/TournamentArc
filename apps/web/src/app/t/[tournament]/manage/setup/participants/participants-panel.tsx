"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { editParticipantInput, type PlayerSearchResult } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { SetupPage } from "@/server/setup-page";

export interface ParticipantsActions {
  search: (input: { tournamentId: string; query: string }) => Promise<ActionResult<PlayerSearchResult[]>>;
  add: (input: {
    slug: string;
    tournamentId: string;
    player: { playerId: string } | { name: string };
    entryName: string;
  }) => Promise<ActionResult<unknown>>;
  edit: (input: {
    slug: string;
    tournamentId: string;
    participantId: string;
    entryName: string;
  }) => Promise<ActionResult<unknown>>;
  remove: (input: {
    slug: string;
    tournamentId: string;
    participantId: string;
  }) => Promise<ActionResult<unknown>>;
}

type Option =
  | {
      key: string;
      kind: "player";
      playerId: string;
      name: string;
      disabled: boolean;
      /** Set when adding goes over the Event's maximum Tournaments per Player: staff can, with this warning. */
      overLimit?: string;
    }
  | { key: string; kind: "create"; name: string; disabled: false };

const SEARCH_DELAY_MS = 200;
const HIGHLIGHT_MS = 2000;

/**
 * Participants (spec §5.4): add one at a time with type-ahead (picking a result adds it, with the
 * Player's name as the Entry Name), edit Entry Names, remove, in Draft.
 */
export function ParticipantsPanel({ setup, actions }: { setup: SetupPage; actions: ParticipantsActions }) {
  const editable = setup.status === "DRAFT";
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const known = useRef<Set<string> | null>(null);

  // Briefly highlight Participants that appear after the first render (the server confirmed them).
  useEffect(() => {
    const ids = new Set(setup.participants.map((p) => p.participantId));
    const previous = known.current;
    known.current = ids;
    if (!previous) return;
    const added = [...ids].filter((id) => !previous.has(id));
    if (added.length === 0) return;
    setFresh((current) => new Set([...current, ...added]));
    const timer = setTimeout(
      () => setFresh((current) => new Set([...current].filter((id) => !added.includes(id)))),
      HIGHLIGHT_MS,
    );
    return () => clearTimeout(timer);
  }, [setup.participants]);

  return (
    <div className="flex flex-col gap-6">
      {editable ? (
        <AddParticipant setup={setup} actions={actions} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Participants are locked once the Tournament has started.
        </p>
      )}
      {setup.participants.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Participants yet.</p>
      ) : (
        <ul aria-label="Participants" className="flex flex-col divide-y rounded-md border">
          {setup.participants.map((p) => (
            <ParticipantRow
              // Remount when the saved Entry Name changes, so the field starts from the server's value.
              key={`${p.participantId}:${p.entryName}`}
              setup={setup}
              participant={p}
              editable={editable}
              actions={actions}
              highlighted={fresh.has(p.participantId)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AddParticipant({ setup, actions }: { setup: SetupPage; actions: ParticipantsActions }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; results: PlayerSearchResult[] } | null>(null);
  const [moved, setMoved] = useState<{ signature: string; index: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latestSearch = useRef(0);
  const { state, run, retry, saving } = useOperation(actions.add, {
    onSaved: () => {
      setQuery("");
      setFound(null);
      setMoved(null);
      inputRef.current?.focus();
    },
  });

  const trimmed = query.trim();
  useEffect(() => {
    const attempt = ++latestSearch.current;
    if (!trimmed) return;
    const timer = setTimeout(async () => {
      let results: PlayerSearchResult[] = [];
      try {
        const result = await actions.search({ tournamentId: setup.tournamentId, query: trimmed });
        if (result.ok) results = result.value;
      } catch {
        // No type-ahead results: the Admin can still create a new Player.
      }
      if (attempt === latestSearch.current) setFound({ query: trimmed, results });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [trimmed, actions, setup.tournamentId]);

  // Options only exist once the search for exactly what is typed has answered, so Enter never
  // picks a result left over from an earlier query.
  const options: Option[] = [];
  if (trimmed && found?.query === trimmed) {
    for (const r of found.results) {
      options.push({
        key: r.playerId,
        kind: "player",
        playerId: r.playerId,
        name: r.name,
        disabled: r.isParticipant,
        overLimit: overLimitWarning(r),
      });
    }
    if (!found.results.some((r) => r.name.toLowerCase() === trimmed.toLowerCase())) {
      options.push({ key: "create", kind: "create", name: trimmed, disabled: false });
    }
  }
  const optionsSignature = options.map((o) => o.key).join("|");
  const lookup = trimmed.toLowerCase();
  // The highlight starts on an exact name match, otherwise on "Create new Player".
  const defaultActive = options.findIndex(
    (o) => !o.disabled && (o.kind === "create" || o.name.toLowerCase() === lookup),
  );
  // A move with the arrow keys only counts for the options it was made on.
  const active = moved?.signature === optionsSignature ? moved.index : defaultActive;

  function add(option: Option) {
    if (option.disabled || saving) return;
    void run({
      slug: setup.slug,
      tournamentId: setup.tournamentId,
      player: option.kind === "player" ? { playerId: option.playerId } : { name: option.name },
      entryName: option.name,
    });
  }

  function move(step: 1 | -1) {
    for (let i = 1; i <= options.length; i++) {
      const index = (((active + step * i) % options.length) + options.length) % options.length;
      if (!options[index]?.disabled) {
        setMoved({ signature: optionsSignature, index });
        return;
      }
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (options.length > 0) move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = options[active];
      if (option) add(option);
    }
  }

  const open = options.length > 0;
  const activeOption = options[active];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <RequiredNote />
        <Label htmlFor="participant-player" required>
          Player
        </Label>
        <Input
          ref={inputRef}
          id="participant-player"
          required
          role="combobox"
          aria-expanded={open}
          aria-controls="participant-player-options"
          aria-autocomplete="list"
          aria-activedescendant={open && activeOption ? `participant-option-${activeOption.key}` : undefined}
          value={query}
          maxLength={100}
          autoComplete="off"
          placeholder="Type a name"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {open && (
          <ul
            id="participant-player-options"
            role="listbox"
            aria-label="Players"
            className="flex flex-col rounded-md border"
          >
            {options.map((o, index) => (
              <li
                key={o.key}
                id={`participant-option-${o.key}`}
                role="option"
                aria-selected={index === active}
                aria-disabled={o.disabled || undefined}
                className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${
                  o.disabled ? "text-muted-foreground" : "cursor-pointer hover:bg-accent"
                } ${index === active ? "bg-accent" : ""}`}
                // Keep focus in the input when clicking an option.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(o)}
              >
                <span className="flex flex-col">
                  <span>{o.kind === "create" ? `Create new Player "${o.name}"` : o.name}</span>
                  {o.kind === "player" && !o.disabled && o.overLimit && (
                    <span className="text-xs text-amber-700 dark:text-amber-400">{o.overLimit}</span>
                  )}
                </span>
                {o.disabled && <span>Already a Participant</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <SaveStatus state={state} onRetry={retry} savedLabel="Participant added" />
    </div>
  );
}

/**
 * The warning when adding this Player would put them over the Event's maximum Tournaments per Player
 * (registration spec §3.3): staff can go over it, so it warns and doesn't refuse. It counts only this
 * Player's entries, since an Admin-typed Player is separate from a User's own.
 */
export function overLimitWarning(r: PlayerSearchResult): string | undefined {
  if (r.eventLimit === null || r.eventEntryCount === null || r.eventEntryCount < r.eventLimit)
    return undefined;
  const n = r.eventEntryCount;
  return `Already in ${n} of this Event's Tournaments (limit ${r.eventLimit}). Adding goes over the limit.`;
}

function ParticipantRow({
  setup,
  participant,
  editable,
  actions,
  highlighted,
}: {
  setup: SetupPage;
  participant: SetupPage["participants"][number];
  editable: boolean;
  actions: ParticipantsActions;
  highlighted: boolean;
}) {
  const [entryName, setEntryName] = useState(participant.entryName);
  const [confirming, setConfirming] = useState(false);
  const edit = useOperation(actions.edit);
  const remove = useOperation(actions.remove);
  const base = {
    slug: setup.slug,
    tournamentId: setup.tournamentId,
    participantId: participant.participantId,
  };
  const reasonId = useId();
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [{ what: "an Entry Name", missing: entryName.trim() === "" }],
    schema: editParticipantInput,
    input: { ...base, entryName },
  });
  const dirty = entryName.trim() !== participant.entryName && reason === null;

  if (!editable) {
    return (
      <li className="flex items-center gap-3 px-3 py-2 text-sm">
        {participant.seed !== null && <span className="text-muted-foreground">#{participant.seed}</span>}
        <span>{participant.entryName}</span>
      </li>
    );
  }

  return (
    <li
      className={`flex flex-col gap-2 px-3 py-2 transition-colors duration-700 ${highlighted ? "bg-accent" : ""}`}
    >
      <form
        className="flex flex-wrap items-center gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && !edit.saving) void edit.run({ ...base, entryName });
        }}
      >
        <Input
          aria-label={`Entry Name of ${participant.entryName}`}
          className="min-w-0 flex-1 basis-48"
          value={entryName}
          maxLength={100}
          autoComplete="off"
          required
          onChange={(e) => setEntryName(e.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={!dirty || edit.saving}
          aria-describedby={reasonId}
        >
          Save
        </Button>
        {confirming ? (
          <>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={remove.saving}
              onClick={() => void remove.run(base)}
            >
              Confirm remove
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${participant.entryName}`}
            onClick={() => setConfirming(true)}
          >
            Remove
          </Button>
        )}
      </form>
      <SubmitReason id={reasonId} reason={reason} />
      <SaveStatus state={edit.state} onRetry={edit.retry} savedLabel="Entry Name saved" />
      <SaveStatus state={remove.state} onRetry={remove.retry} savedLabel="Removed" />
    </li>
  );
}
