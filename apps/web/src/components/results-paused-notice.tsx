import { cn } from "@/lib/utils";

/**
 * The notice staff see on a Tournament that's in progress but Unpublished (ui-core spec §5.3): the
 * server refuses to report or correct Match results until it's Published again.
 */
export function ResultsPausedNotice({ className }: { className?: string }) {
  return (
    <p role="status" className={cn("rounded-md border bg-muted px-3 py-2 text-sm", className)}>
      <strong>Unpublished, results paused.</strong> Match results can&rsquo;t be reported or corrected until
      this Tournament is Published again. Reports queued offline are held and sent after that. Seating and
      Participants can still be edited.
    </p>
  );
}
