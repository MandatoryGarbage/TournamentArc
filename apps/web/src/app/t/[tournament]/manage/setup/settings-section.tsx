"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { SLUG_MAX_LENGTH } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { manageHref } from "@/lib/manage/sections";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { SetupPage } from "@/server/setup-page";
import type { SaveSettingsInput } from "./actions";
import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

type SaveSettings = (input: SaveSettingsInput) => Promise<ActionResult<{ slug: string }>>;
type Settings = Pick<SetupPage, "name" | "slug" | "format" | "grandFinalsReset"> & { titleId: string };

function savedSettings(setup: SetupPage): Settings {
  return {
    name: setup.name,
    slug: setup.slug,
    format: setup.format,
    grandFinalsReset: setup.grandFinalsReset,
    titleId: setup.title.titleId,
  };
}

/** Settings (spec §5.2): name, slug while Unpublished, Title, Format and Grand Finals Reset. */
export function SettingsSection({ setup, action }: SetupSectionProps & { action: SaveSettings }) {
  const saved = savedSettings(setup);
  // Remount whenever the saved values change, so the form always starts from what the server has.
  return <SettingsForm key={JSON.stringify(saved)} setup={setup} saved={saved} action={action} />;
}

function SettingsForm({ setup, saved, action }: { setup: SetupPage; saved: Settings; action: SaveSettings }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Settings>(saved);
  const editable = setup.status === "DRAFT";
  const slugEditable = editable && !setup.published;

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => {
      if (slug !== setup.slug) router.replace(manageHref(slug, "setup"));
    },
  });

  const changes = {
    ...(draft.name !== saved.name && { name: draft.name }),
    ...(slugEditable && draft.slug !== saved.slug && { slug: draft.slug }),
    ...(draft.titleId !== saved.titleId && { titleId: draft.titleId }),
    ...(draft.format !== saved.format && { format: draft.format }),
    ...(draft.grandFinalsReset !== saved.grandFinalsReset && { grandFinalsReset: draft.grandFinalsReset }),
  };
  const dirty = Object.keys(changes).length > 0;
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving || !editable) return;
    void run({ tournamentId: setup.tournamentId, currentSlug: setup.slug, ...changes });
  }

  return (
    <SetupSection
      id="settings"
      title="Settings"
      description={editable ? undefined : "The settings are locked once the Tournament has started."}
    >
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-name">Name</Label>
          <Input
            id="settings-name"
            value={draft.name}
            maxLength={100}
            disabled={!editable}
            autoComplete="off"
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-slug">Slug</Label>
          <Input
            id="settings-slug"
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
              : `Its address is /t/${draft.slug || "…"}. You can change it until you publish.`}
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
          <Label htmlFor="settings-title">Title</Label>
          <select
            id="settings-title"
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
          <Label htmlFor="settings-format">Format</Label>
          <select
            id="settings-format"
            className={selectClass}
            value={draft.format}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, format: e.target.value as Settings["format"] })}
          >
            <option value="SINGLE_ELIMINATION">Single Elimination</option>
            <option value="DOUBLE_ELIMINATION">Double Elimination</option>
          </select>
        </div>

        {draft.format === "DOUBLE_ELIMINATION" && (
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
          <Button type="submit" disabled={!editable || !dirty || saving}>
            Save settings
          </Button>
          <SaveStatus state={state} onRetry={retry} savedLabel="Settings saved" />
        </div>
      </form>
    </SetupSection>
  );
}
