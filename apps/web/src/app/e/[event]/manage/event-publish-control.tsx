"use client";

import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export interface SetEventPublishedInput {
  eventId: string;
  slug: string;
  published: boolean;
}

/**
 * The Publish toggle (events spec §2.3). An Event can go back to Unpublished only while none of its
 * Tournaments is Published: when that's refused, the reason shows next to the button.
 * `action` is the Server Action, passed in so tests can fake it.
 */
export function EventPublishControl({
  eventId,
  slug,
  published,
  action,
}: {
  eventId: string;
  slug: string;
  published: boolean;
  action: (input: SetEventPublishedInput) => Promise<ActionResult<{ published: boolean }>>;
}) {
  const { state, run, retry, saving } = useOperation(action);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={published ? "default" : "secondary"}>{published ? "Published" : "Unpublished"}</Badge>
      <Button
        type="button"
        size="sm"
        variant={published ? "outline" : "default"}
        disabled={saving}
        onClick={() => void run({ eventId, slug, published: !published })}
      >
        {published ? "Unpublish" : "Publish"}
      </Button>
      <SaveStatus state={state} onRetry={retry} savedLabel={published ? "Published" : "Unpublished"} />
    </div>
  );
}
