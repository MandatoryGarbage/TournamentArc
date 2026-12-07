"use client";

import { useState, type FormEvent } from "react";
import { EventBranding } from "@/components/event-branding";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isHexColor } from "@/lib/events/branding";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { EventPage } from "@/server/event-page";
import { EventSection } from "./event-section";
import type { SaveEventBrandingInput } from "./actions";

type SaveBranding = (input: SaveEventBrandingInput) => Promise<ActionResult<{ slug: string }>>;

/**
 * Branding (events spec §2.2, §6.3): the main and accent colors, with a preview. Saves on its own.
 * Leaving a color empty keeps the default look. No contrast checks: pick, look at the preview, change it.
 */
export function EventBrandingSection({ event, action }: { event: EventPage; action: SaveBranding }) {
  // Remount whenever the saved colors change, so the form starts from what the server has.
  return (
    <BrandingForm key={JSON.stringify([event.mainColor, event.accentColor])} event={event} action={action} />
  );
}

function BrandingForm({ event, action }: { event: EventPage; action: SaveBranding }) {
  const [main, setMain] = useState(event.mainColor ?? "");
  const [accent, setAccent] = useState(event.accentColor ?? "");
  const { state, run, retry, saving } = useOperation(action);

  const valid = (value: string) => value === "" || isHexColor(value);
  const changes = {
    ...(main !== (event.mainColor ?? "") && { mainColor: main === "" ? null : main }),
    ...(accent !== (event.accentColor ?? "") && { accentColor: accent === "" ? null : accent }),
  };
  const dirty = Object.keys(changes).length > 0;
  const complete = valid(main) && valid(accent);

  function submit(submitted: FormEvent) {
    submitted.preventDefault();
    if (!dirty || !complete || saving) return;
    void run({ eventId: event.eventId, currentSlug: event.slug, ...changes });
  }

  return (
    <EventSection
      id="branding"
      title="Branding"
      description="Colors for the Event page and its Tournaments' public pages. Staff screens stay as they are."
    >
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <ColorField id="branding-main" label="Main color" value={main} onChange={setMain} />
        <ColorField id="branding-accent" label="Accent color" value={accent} onChange={setAccent} />

        <div className="md:col-span-2">
          <p className="mb-1.5 text-sm font-medium">Preview</p>
          <EventBranding
            preview
            branding={{
              mainColor: isHexColor(main) ? main : null,
              accentColor: isHexColor(accent) ? accent : null,
            }}
            className="flex flex-col gap-3 rounded-lg border p-4"
          >
            <div className="h-2 border-b-4 border-event-accent bg-event-main" aria-hidden />
            <p className="text-lg font-semibold">{event.name}</p>
            <h3 className="text-base font-semibold text-event-accent">Tournaments</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>Upcoming</Badge>
              <Button type="button" size="sm" tabIndex={-1}>
                Register
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              It follows your light or dark setting, and the colors stay the same in both.
            </p>
          </EventBranding>
        </div>

        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <Button type="submit" disabled={!dirty || !complete || saving}>
            Save branding
          </Button>
          <SaveStatus state={state} onRetry={retry} savedLabel="Branding saved" />
        </div>
      </form>
    </EventSection>
  );
}

function ColorField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const invalid = !(value === "" || isHexColor(value));
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={isHexColor(value) ? value : "#808080"}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1"
        />
        <Input
          id={id}
          value={value}
          placeholder="Default"
          maxLength={7}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(e) => onChange(e.target.value.trim())}
        />
        {value !== "" && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
            Clear
          </Button>
        )}
      </div>
      {invalid && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          Use a color like #1d4ed8, or leave it empty for the default.
        </p>
      )}
    </div>
  );
}
