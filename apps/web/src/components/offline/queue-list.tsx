"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ScoreInput } from "@/app/t/[tournament]/manage/queue/score-input";
import { useOfflineState, type OfflineReportingValue } from "@/components/offline/offline-reporting";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody, PanelDescription, PanelHeader, PanelTitle } from "@/components/ui/panel";
import type { BracketSnapshot, QueuedReport, QueuedReportStatus, QueuedResult } from "@/lib/offline/types";
import { snapshotRoundKey } from "@/lib/offline/types";
import { manageHref } from "@/lib/manage/sections";
import { cn } from "@/lib/utils";

// The Queue list (ui-core §6.9 "The queue list"): one row per Queued report, in entry order, with
// the actions each status allows. Opened by the counter chip.

export const statusLabel: Record<QueuedReportStatus, string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  conflict: "Conflict",
  blocked: "Blocked by a conflict",
  notAllowed: "Not allowed",
};

const nameOf = (snapshot: BracketSnapshot, id: string) =>
  snapshot.participants.find((p) => p.id === id)?.entryName ?? "TBD";

/** "Round of 8 · A vs B". */
export function matchName(snapshot: BracketSnapshot, report: QueuedReport): string {
  const match = snapshot.matches.find((m) => m.id === report.matchId);
  const round = match
    ? (snapshot.roundNames[snapshotRoundKey(match.side, match.round)] ?? `Round ${match.round}`)
    : "Match";
  return `${round} · ${nameOf(snapshot, report.participantAId)} vs ${nameOf(snapshot, report.participantBId)}`;
}

/** "A 2–0 B" or "A disqualified". */
export function resultText(snapshot: BracketSnapshot, report: QueuedReport): string {
  const a = nameOf(snapshot, report.participantAId);
  const b = nameOf(snapshot, report.participantBId);
  const { result } = report;
  if (result.outcome === "PLAYED") return `${a} ${result.scoreA}–${result.scoreB} ${b}`;
  return `${nameOf(snapshot, result.dqParticipantId)} disqualified`;
}

const statusTone: Record<QueuedReportStatus, string> = {
  queued: "",
  sending: "",
  sent: "text-success",
  conflict: "border-destructive text-destructive",
  blocked: "border-destructive/60 text-destructive",
  notAllowed: "border-destructive text-destructive",
};

type Action =
  | { kind: "edit"; id: string }
  | { kind: "confirmEdit"; id: string; result: QueuedResult; clears: QueuedReport[] }
  | { kind: "confirmDiscard"; id: string; dependents: QueuedReport[] };

function DependentList({ snapshot, reports }: { snapshot: BracketSnapshot; reports: QueuedReport[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {reports.map((r) => (
        <li key={r.id}>
          {matchName(snapshot, r)}: {resultText(snapshot, r)}
        </li>
      ))}
    </ul>
  );
}

function EditForm({
  offline,
  snapshot,
  report,
  onCancel,
  onNeedsConfirm,
  onDone,
}: {
  offline: OfflineReportingValue;
  snapshot: BracketSnapshot;
  report: QueuedReport;
  onCancel: () => void;
  onNeedsConfirm: (result: QueuedResult, clears: QueuedReport[]) => void;
  onDone: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const match = snapshot.matches.find((m) => m.id === report.matchId);
  const names = [nameOf(snapshot, report.participantAId), nameOf(snapshot, report.participantBId)] as const;
  const apply = (result: QueuedResult) => {
    const clears = offline.previewEdit(report.id, result);
    if (clears.length > 0) return onNeedsConfirm(result, clears);
    const outcome = offline.edit(report.id, result);
    if (outcome.ok) onDone();
    else setMessage(outcome.message || "That result can't be used.");
  };
  return (
    <div className="space-y-3 border-t pt-3">
      <ScoreInput
        names={names}
        firstTo={match?.firstTo ?? 1}
        initial={report.result.outcome === "PLAYED" ? report.result : undefined}
        submitLabel="Save"
        onSubmit={(score) => apply({ outcome: "PLAYED", ...score })}
      />
      <div className="flex flex-wrap gap-2">
        {([report.participantAId, report.participantBId] as const).map((id, i) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            onClick={() => apply({ outcome: "DQ", dqParticipantId: id })}
          >
            Disqualify {names[i]}
          </Button>
        ))}
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}

/** Whether the page the Organizer is on opens the Match panel for a correction request. */
const handlesCorrection = (pathname: string) => /\/manage\/(queue|bracket)\/?$/.test(pathname);

export function QueueList({ open, onClose }: { open: boolean; onClose: () => void }) {
  const offline = useOfflineState();
  const router = useRouter();
  const pathname = usePathname();
  const [action, setAction] = useState<Action | null>(null);
  // Why the last Discard or confirmed Edit did nothing, shown on that row instead of closing silently.
  const [refusal, setRefusal] = useState<{ id: string; message: string } | null>(null);
  const snapshot = offline?.snapshot ?? null;
  if (!offline || !snapshot) return null;

  const { queue, replaying, counts } = offline;
  const canSendNow = !replaying && queue.some((r) => r.status === "queued");

  return (
    <Panel open={open} onClose={onClose} className="sm:max-w-xl">
      <PanelHeader>
        <PanelTitle>Reports not sent</PanelTitle>
        <PanelDescription>
          {counts.notSent} {counts.notSent === 1 ? "report is" : "reports are"} kept on this device and sent
          in the order you entered them.
        </PanelDescription>
      </PanelHeader>
      <PanelBody>
        {canSendNow && (
          <Button type="button" variant="secondary" onClick={() => void offline.sendNow()}>
            Send now
          </Button>
        )}
        <ol className="space-y-2" aria-label="Queued reports">
          {queue.map((report) => {
            const mine = action && action.id === report.id ? action : null;
            const editable = report.status === "queued" && !replaying;
            const discardable =
              report.status !== "sent" &&
              report.status !== "sending" &&
              !(replaying && report.status === "queued");
            return (
              <li
                key={report.id}
                data-queue-status={report.status}
                className={cn(
                  "space-y-2 rounded-lg border p-3 text-sm",
                  report.status === "queued" || report.status === "sending" ? "provisional-surface" : "",
                  (report.status === "conflict" || report.status === "notAllowed") && "border-destructive/60",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{matchName(snapshot, report)}</p>
                    <p className="break-words text-muted-foreground">{resultText(snapshot, report)}</p>
                  </div>
                  <Badge variant="outline" className={cn("bg-background", statusTone[report.status])}>
                    {statusLabel[report.status]}
                  </Badge>
                </div>
                {report.conflictReason && (report.status === "conflict" || report.status === "blocked") && (
                  <p className="text-destructive">{report.conflictReason}</p>
                )}
                {refusal?.id === report.id && (
                  <p role="alert" className="text-sm text-destructive">
                    {refusal.message}
                  </p>
                )}
                {!mine && (
                  <div className="flex flex-wrap gap-2">
                    {editable && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Edit ${matchName(snapshot, report)}`}
                        onClick={() => setAction({ kind: "edit", id: report.id })}
                      >
                        Edit
                      </Button>
                    )}
                    {report.status === "conflict" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          offline.requestCorrection(report.id);
                          onClose();
                          if (!handlesCorrection(pathname))
                            router.push(
                              manageHref(
                                { slug: offline.slug, eventSlug: offline.eventSlug ?? null },
                                "queue",
                              ),
                            );
                        }}
                      >
                        Correct instead?
                      </Button>
                    )}
                    {discardable && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Discard ${matchName(snapshot, report)}`}
                        onClick={() => {
                          setRefusal(null);
                          setAction({
                            kind: "confirmDiscard",
                            id: report.id,
                            dependents: offline.previewDiscard(report.id),
                          });
                        }}
                      >
                        Discard
                      </Button>
                    )}
                  </div>
                )}
                {mine?.kind === "edit" && (
                  <EditForm
                    offline={offline}
                    snapshot={snapshot}
                    report={report}
                    onCancel={() => setAction(null)}
                    onDone={() => setAction(null)}
                    onNeedsConfirm={(result, clears) =>
                      setAction({ kind: "confirmEdit", id: report.id, result, clears })
                    }
                  />
                )}
                {mine?.kind === "confirmEdit" && (
                  <div role="alertdialog" aria-label="Confirm edit" className="space-y-2 border-t pt-3">
                    <p>Changing the winner clears the reports that depend on this one:</p>
                    <DependentList snapshot={snapshot} reports={mine.clears} />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          const outcome = offline.edit(report.id, mine.result);
                          if (!outcome.ok) {
                            setRefusal({
                              id: report.id,
                              message: outcome.message || "That result can't be used.",
                            });
                          }
                          setAction(null);
                        }}
                      >
                        Clear them and save
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setAction(null)}>
                        Keep it as it is
                      </Button>
                    </div>
                  </div>
                )}
                {mine?.kind === "confirmDiscard" && (
                  <div role="alertdialog" aria-label="Confirm discard" className="space-y-2 border-t pt-3">
                    {mine.dependents.length > 0 ? (
                      <>
                        <p>Discarding this report also discards the reports that depend on it:</p>
                        <DependentList snapshot={snapshot} reports={mine.dependents} />
                      </>
                    ) : report.status === "conflict" ? (
                      <p>Discard this report? The reports it holds are checked again.</p>
                    ) : (
                      <p>Discard this report? It won&apos;t be sent.</p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          const outcome = offline.discard(report.id);
                          // A run started since the dialog opened and is sending this report: say so.
                          if (outcome.refused) setRefusal({ id: report.id, message: outcome.refused });
                          setAction(null);
                        }}
                      >
                        Discard
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setAction(null)}>
                        Keep
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </PanelBody>
    </Panel>
  );
}
