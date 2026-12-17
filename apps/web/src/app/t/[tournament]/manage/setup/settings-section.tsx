"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import {
  bracketFormatOf,
  editTournamentSettingsInput,
  DESCRIPTION_MAX_LENGTH,
  FORMAT_NAMES,
  formatChainName,
  type TournamentFormat,
  keepsStages,
  ROUND_NAME_MAX_LENGTH,
  type RoundNames,
  SLUG_MAX_LENGTH,
  withoutBlankNames,
} from "@tournamentarc/shared";
import { MarkdownField } from "@/components/markdown/markdown-field";
import { SaveStatus } from "@/components/save-status";
import { ScheduleField, useScheduleZone } from "@/components/schedule/schedule-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import { manageHref } from "@/lib/manage/sections";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { draftOf, scheduleChange, type ScheduleDraft } from "@/lib/schedule/draft";
import { tournamentHref } from "@/lib/tournament-paths";
import type { SetupPage } from "@/server/setup-page";
import type { SaveSettingsInput } from "./actions";
import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";
import { stagesEdited } from "./stages/default-stages";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

type SaveSettings = (input: SaveSettingsInput) => Promise<ActionResult<{ slug: string }>>;
type Settings = Pick<SetupPage, "name" | "slug" | "grandFinalsReset" | "nameRoundsFrom" | "roundNames"> & {
  /** The Round names of every Bracket after the first, by the Bracket's first Stage id (the first's are `roundNames`). */
  otherRoundNames: Record<string, RoundNames>;
  /** The preset, or `null` for a custom sequence of Stages, which isn't a choice (stage-sequences spec §4.2). */
  format: TournamentFormat | null;
  titleId: string;
  /** `""` when there is none. */
  description: string;
  schedule: ScheduleDraft;
};

function savedSettings(setup: SetupPage): Settings {
  return {
    name: setup.name,
    slug: setup.slug,
    format: setup.preset,
    grandFinalsReset: setup.grandFinalsReset,
    nameRoundsFrom: setup.nameRoundsFrom,
    roundNames: setup.roundNames,
    otherRoundNames: Object.fromEntries(setup.brackets.slice(1).map((b) => [b.bracketId, b.roundNames])),
    titleId: setup.title.titleId,
    description: setup.description ?? "",
    schedule: draftOf(setup.schedule, setup.event !== null),
  };
}

/**
 * Settings (spec §5.2): name, slug while Unpublished, Title, Format, Name Rounds from, Round names, description and Grand
 * Finals Reset. The description, Name Rounds from and Round names are display only, so it stays editable after the Tournament starts.
 */
export function SettingsSection({ setup, action }: SetupSectionProps & { action: SaveSettings }) {
  const saved = savedSettings(setup);
  // Remount whenever the saved values change, so the form always starts from what the server has.
  return <SettingsForm key={JSON.stringify(saved)} setup={setup} saved={saved} action={action} />;
}

function SettingsForm({ setup, saved, action }: { setup: SetupPage; saved: Settings; action: SaveSettings }) {
  const router = useRouter();
  const reasonId = useId();
  const [draft, setDraft] = useState<Settings>(saved);
  const editable = setup.status === "DRAFT";
  const slugEditable = editable && !setup.published;
  const zone = useScheduleZone(draft.schedule);
  // Changing the Format rebuilds the Stages unless only the Bracket's Format changes. Stages the Admin has
  // set up themselves are only replaced once they say so (round-robin spec §3.1).
  const picked = draft.format !== null && draft.format !== saved.format ? draft.format : null;
  const rebuilds = picked !== null && (saved.format === null || !keepsStages(saved.format, picked));
  const needsConfirm = editable && rebuilds && stagesEdited(setup);
  const [confirmedRebuild, setConfirmedRebuild] = useState(false);
  const bracket = picked ? bracketFormatOf(picked) : setup.bracketFormat;
  // Grand Finals only follow a Double Elimination last Stage, so the Reset only shows then (spec §2.1).
  const lastIsDoubleElimination = picked
    ? bracketFormatOf(picked) === "DOUBLE_ELIMINATION"
    : setup.stages.at(-1)?.format === "DOUBLE_ELIMINATION";

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => {
      if (slug !== setup.slug) router.replace(manageHref({ slug, eventSlug: setup.eventSlug }, "setup"));
    },
  });

  // Each Bracket after the first keeps its own names, saved to its first Stage.
  const changedBrackets = setup.brackets.slice(1).flatMap((b) => {
    const names = draft.otherRoundNames[b.bracketId] ?? {};
    return JSON.stringify(withoutBlankNames(names)) !== JSON.stringify(saved.otherRoundNames[b.bracketId])
      ? [{ bracketId: b.bracketId, names }]
      : [];
  });
  const changes = {
    ...(editable && draft.name !== saved.name && { name: draft.name }),
    ...(slugEditable && draft.slug !== saved.slug && { slug: draft.slug }),
    ...(editable && draft.titleId !== saved.titleId && { titleId: draft.titleId }),
    ...(editable && picked !== null && { format: picked }),
    ...(editable &&
      draft.grandFinalsReset !== saved.grandFinalsReset && { grandFinalsReset: draft.grandFinalsReset }),
    ...(draft.description.trim() !== saved.description.trim() && { description: draft.description }),
    ...(editable && { schedule: scheduleChange(saved.schedule, draft.schedule, zone, setup.event !== null) }),
    ...(draft.nameRoundsFrom !== saved.nameRoundsFrom && { nameRoundsFrom: draft.nameRoundsFrom }),
    ...(JSON.stringify(withoutBlankNames(draft.roundNames)) !== JSON.stringify(saved.roundNames) && {
      roundNames: draft.roundNames,
    }),
    ...(changedBrackets.length > 0 && { bracketRoundNames: changedBrackets }),
  };
  // `schedule` is `undefined` when it didn't change.
  const dirty = Object.values(changes).some((change) => change !== undefined);
  const unconfirmed = needsConfirm && !confirmedRebuild;
  // The same rule the server enforces: the shared schema, on what would be sent.
  const reason =
    submitBlocker({
      required: [
        { what: "a name", missing: editable && draft.name.trim() === "" },
        { what: "a slug", missing: slugEditable && draft.slug.trim() === "" },
        { what: "a time zone", missing: editable && draft.schedule.startsAt !== "" && zone === "" },
      ],
      schema: editTournamentSettingsInput,
      input: { tournamentId: setup.tournamentId, ...changes },
    }) ?? (unconfirmed ? 'Tick "Replace them" to change the Format' : null);
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving || reason) return;
    void run({ tournamentId: setup.tournamentId, ...changes });
  }

  return (
    <SetupSection
      id="settings"
      title="Settings"
      description={
        editable
          ? undefined
          : "The settings are locked once the Tournament has started, except the description, Name Rounds from and Round names."
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2">
        {editable && <RequiredNote className="md:col-span-2" />}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-name" required={editable}>
            Name
          </Label>
          <Input
            id="settings-name"
            required={editable}
            value={draft.name}
            maxLength={100}
            disabled={!editable}
            autoComplete="off"
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-slug" required={slugEditable}>
            Slug
          </Label>
          <Input
            id="settings-slug"
            required={slugEditable}
            value={draft.slug}
            maxLength={SLUG_MAX_LENGTH}
            disabled={!slugEditable}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={taken ? true : undefined}
            onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
          />
          <p className="text-sm text-muted-foreground">
            {setup.published
              ? "Locked while Published, so shared links keep working."
              : `Its address is ${tournamentHref({ slug: draft.slug || "…", eventSlug: setup.eventSlug })}. ${
                  editable
                    ? "You can change it until you publish."
                    : "It's locked now the Tournament has started."
                }`}
          </p>
          {taken && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setDraft({ ...draft, slug: taken.suggestion })}
            >
              Use &quot;{taken.suggestion}&quot;
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-title" required={editable}>
            Title
          </Label>
          <select
            id="settings-title"
            required={editable}
            className={selectClass}
            value={draft.titleId}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, titleId: e.target.value })}
          >
            {setup.titles.map((t) => (
              <option key={t.titleId} value={t.titleId}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-format" required={editable}>
            Format
          </Label>
          <select
            id="settings-format"
            required={editable}
            className={selectClass}
            value={draft.format ?? "custom"}
            disabled={!editable}
            onChange={(e) => {
              setConfirmedRebuild(false);
              setDraft({ ...draft, format: e.target.value as TournamentFormat });
            }}
          >
            {saved.format === null && (
              // Not a choice of its own: it's what the Stages are now (spec §4.2).
              <option value="custom" disabled>
                Custom: {formatChainName(setup.formatChain)}
              </option>
            )}
            <option value="SINGLE_ELIMINATION">{FORMAT_NAMES.SINGLE_ELIMINATION}</option>
            <option value="DOUBLE_ELIMINATION">{FORMAT_NAMES.DOUBLE_ELIMINATION}</option>
            <option value="ROUND_ROBIN">{FORMAT_NAMES.ROUND_ROBIN}</option>
            <option value="ROUND_ROBIN_SINGLE_ELIMINATION">
              {FORMAT_NAMES.ROUND_ROBIN_SINGLE_ELIMINATION}
            </option>
            <option value="ROUND_ROBIN_DOUBLE_ELIMINATION">
              {FORMAT_NAMES.ROUND_ROBIN_DOUBLE_ELIMINATION}
            </option>
          </select>
          {picked === null && (
            <p className="text-sm text-muted-foreground">
              The Format follows the Stages: add or remove Stages to change it.
            </p>
          )}
          {rebuilds && picked && (
            <p className="text-sm text-muted-foreground" role="note">
              Saving this Format replaces the Stages with the ones {FORMAT_NAMES[picked]} starts with.
            </p>
          )}
          {needsConfirm && (
            <label className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={confirmedRebuild}
                onChange={(e) => setConfirmedRebuild(e.target.checked)}
              />
              <span>You have changed the Stages. Replace them.</span>
            </label>
          )}
        </div>

        {bracket && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="settings-round-names">Name Rounds from</Label>
            <select
              id="settings-round-names"
              className={selectClass}
              value={draft.nameRoundsFrom}
              onChange={(e) =>
                setDraft({ ...draft, nameRoundsFrom: e.target.value as Settings["nameRoundsFrom"] })
              }
            >
              <option value="TOP_8">Top 8</option>
              <option value="TOP_16">Top 16</option>
              <option value="TOP_32">Top 32</option>
              <option value="OFF">Off</option>
            </select>
            <p className="text-sm text-muted-foreground">
              {draft.nameRoundsFrom === "OFF"
                ? "Every Round is numbered."
                : bracket === "SINGLE_ELIMINATION"
                  ? "Later Rounds are named, such as Quarters and Semis. Earlier ones are numbered."
                  : "Later Rounds are named, such as Winners Semis and Losers Top 8. Earlier ones are numbered."}
            </p>
          </div>
        )}

        <div className="md:col-span-2">
          <ScheduleField
            idPrefix="settings"
            draft={draft.schedule}
            onChange={(schedule) => setDraft({ ...draft, schedule })}
            event={setup.event ?? undefined}
            disabled={!editable}
          />
        </div>

        <div className="flex flex-col gap-1.5 md:col-span-2">
          <Label htmlFor="settings-description">Description</Label>
          <MarkdownField
            id="settings-description"
            value={draft.description}
            maxLength={DESCRIPTION_MAX_LENGTH}
            onChange={(description) => setDraft({ ...draft, description })}
          />
        </div>

        {setup.rounds.length > 0 && (
          <fieldset className="flex flex-col gap-2 md:col-span-2">
            <legend className="text-sm font-medium">Round names</legend>
            <p className="text-sm text-muted-foreground">
              Give any Round a name of your own, such as &quot;Pools Finals&quot;. Leave it empty, or press
              Reset, to use the generated name. Names apply to the whole Bracket, and are cleared if the
              Format or the number of Participants changes the Bracket.
            </p>
            {setup.brackets.length > 1 ? (
              // Several Brackets: one group each, named by its first Stage, saved to that Stage (spec §9).
              setup.brackets.map((bracket, i) => (
                <div
                  key={bracket.bracketId}
                  role="group"
                  aria-label={`Round names: ${bracket.name}`}
                  className="flex flex-col gap-2"
                >
                  <h4 className="text-sm font-medium">{bracket.name}</h4>
                  <RoundNameFields
                    rounds={bracket.rounds}
                    names={i === 0 ? draft.roundNames : (draft.otherRoundNames[bracket.bracketId] ?? {})}
                    onChange={(names) =>
                      setDraft(
                        i === 0
                          ? { ...draft, roundNames: names }
                          : {
                              ...draft,
                              otherRoundNames: { ...draft.otherRoundNames, [bracket.bracketId]: names },
                            },
                      )
                    }
                  />
                </div>
              ))
            ) : (
              <RoundNameFields
                rounds={setup.rounds}
                names={draft.roundNames}
                onChange={(roundNames) => setDraft({ ...draft, roundNames })}
              />
            )}
          </fieldset>
        )}

        {lastIsDoubleElimination && (
          <div className="flex items-start gap-3 md:col-span-2">
            <input
              id="settings-reset"
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={draft.grandFinalsReset}
              disabled={!editable}
              onChange={(e) => setDraft({ ...draft, grandFinalsReset: e.target.checked })}
            />
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="settings-reset">Grand Finals Reset</Label>
              <p className="text-sm text-muted-foreground">
                If the Losers Bracket winner wins the first Grand Finals set, a second one decides it.
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <Button type="submit" disabled={!dirty || saving || reason !== null} aria-describedby={reasonId}>
            Save settings
          </Button>
          <SubmitReason id={reasonId} reason={reason} />
          <SaveStatus state={state} onRetry={retry} savedLabel="Settings saved" />
        </div>
      </form>
    </SetupSection>
  );
}

/** The inputs for naming a Bracket's Rounds: one per Round, with a Reset to the generated name. */
function RoundNameFields({
  rounds,
  names,
  onChange,
}: {
  rounds: SetupPage["rounds"];
  names: RoundNames;
  onChange: (names: RoundNames) => void;
}) {
  return (
    <ul className="grid gap-2 md:grid-cols-2">
      {rounds.map((round) => {
        const value = names[round.key] ?? "";
        return (
          <li key={round.key} className="flex items-center gap-2">
            <Input
              aria-label={`${round.side} ${round.generated}`}
              value={value}
              placeholder={round.generated}
              maxLength={ROUND_NAME_MAX_LENGTH}
              autoComplete="off"
              onChange={(e) => onChange({ ...names, [round.key]: e.target.value })}
            />
            <span className="w-28 shrink-0 text-xs text-muted-foreground">{round.side}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={value === ""}
              aria-label={`Reset ${round.side} ${round.generated} to its generated name`}
              onClick={() => onChange({ ...names, [round.key]: "" })}
            >
              Reset
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
