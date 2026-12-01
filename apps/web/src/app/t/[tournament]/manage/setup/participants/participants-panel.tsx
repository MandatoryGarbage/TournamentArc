"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { PlayerSearchResult } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

type Chosen = { playerId: string; name: string } | { newName: string };

const SEARCH_DELAY_MS = 200;

/** Participants (spec §5.4): add one at a time with type-ahead, edit Entry Names, remove, in Draft. */
export function ParticipantsPanel({ setup, actions }: { setup: SetupPage; actions: ParticipantsActions }) {
  const editable = setup.status === "DRAFT";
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
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AddParticipant({ setup, actions }: { setup: SetupPage; actions: ParticipantsActions }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlayerSearchResult[]>([]);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [entryName, setEntryName] = useState("");
  const latestSearch = useRef(0);
  const { state, run, retry, saving } = useOperation(actions.add, {
    onSaved: () => {
      setQuery("");
      setResults([]);
      setChosen(null);
      setEntryName("");
    },
  });

  const trimmed = query.trim();
  useEffect(() => {
    const attempt = ++latestSearch.current;
    if (!trimmed || chosen) return;
    const timer = setTimeout(async () => {
      try {
        const result = await actions.search({ tournamentId: setup.tournamentId, query: trimmed });
        if (attempt === latestSearch.current) setResults(result.ok ? result.value : []);
      } catch {
        if (attempt === latestSearch.current) setResults([]);
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [trimmed, chosen, actions, setup.tournamentId]);

  function choose(next: Chosen) {
    setChosen(next);
    setEntryName("playerId" in next ? next.name : next.newName);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!chosen || saving || !entryName.trim()) return;
    void run({
      slug: setup.slug,
      tournamentId: setup.tournamentId,
      player: "playerId" in chosen ? { playerId: chosen.playerId } : { name: chosen.newName },
      entryName,
    });
  }

  const shown = trimmed ? results : [];
  const exact = shown.some((r) => r.name.toLowerCase() === trimmed.toLowerCase());

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="participant-player">Player</Label>
        <Input
          id="participant-player"
          value={chosen ? ("playerId" in chosen ? chosen.name : chosen.newName) : query}
          readOnly={!!chosen}
          maxLength={100}
          autoComplete="off"
          placeholder="Type a name"
          onChange={(e) => setQuery(e.target.value)}
        />
        {chosen && (
          <p className="text-sm text-muted-foreground">
            {"playerId" in chosen ? "Existing Player." : "A new Player will be created."}{" "}
            <button
              type="button"
              className="underline"
              onClick={() => {
                setChosen(null);
                setEntryName("");
              }}
            >
              Change Player
            </button>
          </p>
        )}
        {!chosen && trimmed && (
          <ul aria-label="Players" className="flex flex-col rounded-md border">
            {shown.map((r) => (
              <li key={r.playerId}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => choose({ playerId: r.playerId, name: r.name })}
                >
                  <span>{r.name}</span>
                  {r.isParticipant && <span className="text-muted-foreground">Already a Participant</span>}
                </button>
              </li>
            ))}
            {!exact && (
              <li>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => choose({ newName: trimmed })}
                >
                  Create new Player &quot;{trimmed}&quot;
                </button>
              </li>
            )}
          </ul>
        )}
      </div>

      {chosen && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="participant-entry-name">Entry Name</Label>
          <Input
            id="participant-entry-name"
            value={entryName}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => setEntryName(e.target.value)}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!chosen || !entryName.trim() || saving}>
          Add Participant
        </Button>
        <SaveStatus state={state} onRetry={retry} savedLabel="Participant added" />
      </div>
    </form>
  );
}

function ParticipantRow({
  setup,
  participant,
  editable,
  actions,
}: {
  setup: SetupPage;
  participant: SetupPage["participants"][number];
  editable: boolean;
  actions: ParticipantsActions;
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
  const dirty = entryName.trim() !== participant.entryName && entryName.trim() !== "";

  if (!editable) {
    return (
      <li className="flex items-center gap-3 px-3 py-2 text-sm">
        {participant.seed !== null && <span className="text-muted-foreground">#{participant.seed}</span>}
        <span>{participant.entryName}</span>
      </li>
    );
  }

  return (
    <li className="flex flex-col gap-2 px-3 py-2">
      <form
        className="flex flex-wrap items-center gap-2"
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
          onChange={(e) => setEntryName(e.target.value)}
        />
        <Button type="submit" variant="outline" size="sm" disabled={!dirty || edit.saving}>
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
      <SaveStatus state={edit.state} onRetry={edit.retry} savedLabel="Entry Name saved" />
      <SaveStatus state={remove.state} onRetry={remove.retry} savedLabel="Removed" />
    </li>
  );
}
