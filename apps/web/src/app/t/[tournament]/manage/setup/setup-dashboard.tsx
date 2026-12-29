import { Card, CardContent } from "@/components/ui/card";
import type { SetupPage } from "@/server/setup-page";
import { closeCheckInAction, openCheckInAction } from "../participants/check-in-actions";
import {
  deleteTournamentAction,
  resetTournamentAction,
  saveSettingsAction,
  setCheckInEnabledAction,
  setPublishedAction,
  setRegistrationOpenAction,
} from "./actions";
import { CheckInSection } from "./check-in-section";
import { DeleteTournament } from "./delete-tournament";
import { ParticipantsSection } from "./participants-section";
import { ProjectedSection } from "./projected-section";
import { PublishControl } from "./publish-control";
import { ReadinessChecklistView } from "./readiness-checklist";
import { RegistrationControl } from "./registration-control";
import { ResetTournament } from "./reset-tournament";
import { SeedsSection } from "./seeds-section";
import { SettingsSection } from "./settings-section";
import { StaffSection } from "./staff-section";
import { StagesSection } from "./stages-section";
import { StartStage1 } from "./start-stage-1";

const checkInActions = {
  setEnabled: setCheckInEnabledAction,
  open: openCheckInAction,
  close: closeCheckInAction,
};

/**
 * The setup dashboard (ui-core spec §5.2): one page, not a wizard. The readiness checklist stays at
 * the top while you scroll; each section below saves on its own. Every section gets the same `setup`
 * read (see section-props.ts), so a save that revalidates the page updates the checklist and all
 * sections together. Last save wins, and nothing here is live.
 */
export function SetupDashboard({ setup }: { setup: SetupPage }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Setup</h1>
      {/* Sticks below the site header, and the phone Event bar when there is one (manage/layout.tsx). */}
      {/* On a desktop, a big Projected Bracket is wider than this column (issue #260), so an opaque backing
          runs from the card to the window's edge, to keep the drawing from scrolling past beside it. */}
      <Card
        className="sticky top-[var(--staff-sticky-top,0px)] z-10 shadow-sm lg:after:absolute lg:after:-inset-y-px lg:after:left-full lg:after:w-[calc(max(0px,50vw_-_32rem)_+_0.5rem)] lg:after:bg-background"
        aria-label="Readiness"
      >
        <CardContent className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <ReadinessChecklistView checklist={setup.checklist} />
          <div className="flex flex-col gap-2">
            <PublishControl
              tournamentId={setup.tournamentId}
              slug={setup.slug}
              published={setup.published}
              status={setup.status}
              event={setup.event}
              action={setPublishedAction}
            />
            {/* A Tournament in an Event has no switch of its own: the Event has one (registration spec §3.2). */}
            {setup.eventSlug === null && (
              <RegistrationControl
                tournamentId={setup.tournamentId}
                open={setup.registrationOpen}
                published={setup.published}
                draft={setup.status === "DRAFT"}
                checkInOpen={setup.checkIn.enabled && setup.checkIn.open}
                action={setRegistrationOpenAction}
              />
            )}
          </div>
          <StartStage1 setup={setup} />
        </CardContent>
      </Card>
      <SettingsSection setup={setup} action={saveSettingsAction} />
      <ParticipantsSection setup={setup} />
      <CheckInSection setup={setup} actions={checkInActions} />
      <StagesSection setup={setup} />
      <SeedsSection setup={setup} />
      <StaffSection setup={setup} />
      <ProjectedSection setup={setup} />
      {/* The danger zone: what can't be undone. */}
      {setup.status !== "DRAFT" && (
        <ResetTournament
          tournamentId={setup.tournamentId}
          name={setup.name}
          resultCount={setup.resultCount}
          eventRegistrationOpen={(setup.event?.published && setup.event.registrationOpen) ?? false}
          action={resetTournamentAction}
        />
      )}
      <DeleteTournament
        tournamentId={setup.tournamentId}
        name={setup.name}
        status={setup.status}
        action={deleteTournamentAction}
      />
    </div>
  );
}
