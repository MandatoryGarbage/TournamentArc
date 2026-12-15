import { AlertTriangleIcon, CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { ReadinessChecklist } from "@/server/setup-page";
import { cn } from "@/lib/utils";

type Level = "ok" | "blocked" | "warning";

const levelClass: Record<Level, string> = {
  ok: "text-success",
  blocked: "text-destructive",
  warning: "text-amber-700 dark:text-amber-400",
};

function Item({ level, children }: { level: Level; children: ReactNode }) {
  const Icon = level === "ok" ? CheckIcon : level === "blocked" ? XIcon : AlertTriangleIcon;
  return (
    <li data-level={level} className={cn("flex items-center gap-1.5 text-sm font-medium", levelClass[level])}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The readiness checklist (spec §5.2): Participants, Stages, warnings and Seeds, blocking problems
 * red and warnings amber, with the problems' own words below. Pure: it only shows `checklist`,
 * which the setup read re-derives from what's saved.
 */
export function ReadinessChecklistView({ checklist }: { checklist: ReadinessChecklist }) {
  const { participantCount, seededCount, stageCount, blocked, warnings } = checklist;
  const unseeded = participantCount - seededCount;

  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="Readiness checklist" className="flex flex-wrap gap-x-5 gap-y-1">
        <Item level={checklist.hasEnoughParticipants ? "ok" : "blocked"}>
          {plural(participantCount, "Participant", "Participants")}
          {!checklist.hasEnoughParticipants && " (at least 2 needed)"}
        </Item>
        <Item level={checklist.stagesValid ? "ok" : "blocked"}>
          {stageCount === 0
            ? "No Stages"
            : checklist.stagesValid
              ? "Stages valid"
              : plural(blocked.length, "Stage problem", "Stage problems")}
        </Item>
        {checklist.notRunnable && (
          // The reason is in the Stages section, which is where to change it: keep this panel short.
          <Item level="blocked">Can&apos;t be started yet: see Stages</Item>
        )}
        <Item level={warnings.length > 0 ? "warning" : "ok"}>
          {warnings.length > 0 ? plural(warnings.length, "warning", "warnings") : "No warnings"}
        </Item>
        <Item level={checklist.seedsComplete ? "ok" : "blocked"}>
          {checklist.seedsComplete
            ? "Seeds complete"
            : participantCount === 0
              ? "No Seeds"
              : `${plural(unseeded, "Participant", "Participants")} without a Seed`}
        </Item>
      </ul>
      {(blocked.length > 0 || warnings.length > 0) && (
        <ul className="flex flex-col gap-0.5 text-sm">
          {blocked.map((p, i) => (
            <li key={`b${i}`} className={levelClass.blocked}>
              {p.message}
            </li>
          ))}
          {warnings.map((p, i) => (
            <li key={`w${i}`} className={levelClass.warning}>
              {p.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
