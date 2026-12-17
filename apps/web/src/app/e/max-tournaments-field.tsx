"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The text a maximum Tournaments per Player is typed as: digits only, `""` for no limit. Anything else
 * the browser lets through (an "e", a minus sign) is dropped.
 */
export function cleanMaxTournaments(typed: string): string {
  return typed.replace(/\D/g, "").replace(/^0+/, "");
}

/** The number the typed text means, or `null` for no limit (empty). */
export function parseMaxTournaments(typed: string): number | null {
  return typed === "" ? null : Number(typed);
}

/**
 * The Event's maximum Tournaments per Player (registration spec §3.3), shared by Create Event and the
 * dashboard's Registration section. A whole number of at least 1; empty means no limit.
 */
export function MaxTournamentsField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Maximum Tournaments per Player</Label>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className="max-w-40"
        placeholder="No limit"
        value={value}
        maxLength={4}
        onChange={(e) => onChange(cleanMaxTournaments(e.target.value))}
      />
      <p className="text-sm text-muted-foreground">
        How many of this Event&rsquo;s Tournaments one Player can enter, counting the ones that have started
        or finished. Leave it empty for no limit. Staff can still add a Player over it.
      </p>
    </div>
  );
}
