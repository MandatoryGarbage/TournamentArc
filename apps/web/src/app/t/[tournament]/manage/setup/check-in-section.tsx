"use client";

import Link from "next/link";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { manageHref } from "@/lib/manage/sections";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";

export interface CheckInSectionActions {
  setEnabled: (input: { tournamentId: string; enabled: boolean }) => Promise<ActionResult<unknown>>;
  open: (input: { tournamentId: string }) => Promise<ActionResult<unknown>>;
  close: (input: { tournamentId: string }) => Promise<ActionResult<unknown>>;
}

/**
 * Check-in (registration spec §6.1): off by default. With it on, the Admin opens and closes it by hand
 * while the Tournament is in Draft, here or on the Participants screen, where Organizers check people in.
 * Starting Stage 1 ends it.
 */
export function CheckInSection({ setup, actions }: SetupSectionProps & { actions: CheckInSectionActions }) {
  const { checkIn } = setup;
  const draft = setup.status === "DRAFT";
  const toggle = useOperation(actions.setEnabled);
  const open = useOperation(actions.open);
  const close = useOperation(actions.close);
  const busy = toggle.saving || open.saving || close.saving;

  return (
    <SetupSection
      id="check-in"
      title="Check-in"
      description={
        draft
          ? "Confirm who's actually there before the Tournament starts. Opening check-in closes registration, and closing it removes nobody."
          : "Check-in ended when the Tournament started."
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <input
            id="check-in-enabled"
            type="checkbox"
            className="mt-1 size-4 accent-primary"
            checked={checkIn.enabled}
            disabled={!draft || busy}
            onChange={(e) => void toggle.run({ tournamentId: setup.tournamentId, enabled: e.target.checked })}
          />
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="check-in-enabled">Use check-in for this Tournament</Label>
            <p className="text-sm text-muted-foreground">
              Participants check in, or Organizers check them in on the{" "}
              <Link
                className="underline"
                href={manageHref({ slug: setup.slug, eventSlug: setup.eventSlug }, "participants")}
              >
                Participants screen
              </Link>
              .
            </p>
          </div>
        </div>
        <SaveStatus state={toggle.state} onRetry={toggle.retry} savedLabel="Saved" />

        {checkIn.enabled && (
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={checkIn.open ? "default" : "secondary"}>
              {checkIn.open ? "Check-in open" : "Check-in closed"}
            </Badge>
            <span className="text-sm text-muted-foreground">
              {checkIn.checkedInCount} of {checkIn.checkedInCount + checkIn.notCheckedInCount} checked in
            </span>
            {draft &&
              (checkIn.open ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void close.run({ tournamentId: setup.tournamentId })}
                >
                  Close check-in
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void open.run({ tournamentId: setup.tournamentId })}
                >
                  Open check-in
                </Button>
              ))}
            <SaveStatus state={open.state} onRetry={open.retry} savedLabel="Check-in opened" />
            <SaveStatus state={close.state} onRetry={close.retry} savedLabel="Check-in closed" />
          </div>
        )}
      </div>
    </SetupSection>
  );
}
