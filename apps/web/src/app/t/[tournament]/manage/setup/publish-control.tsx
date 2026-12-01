"use client";

import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export interface SetPublishedInput {
  tournamentId: string;
  slug: string;
  published: boolean;
}

/**
 * The Publish toggle (spec §5.3). A Tournament goes back to Unpublished only while in Draft, so
 * once it has Started, it only says it's Published.
 */
export function PublishControl({
  tournamentId,
  slug,
  published,
  draft,
  action,
}: {
  tournamentId: string;
  slug: string;
  published: boolean;
  draft: boolean;
  action: (input: SetPublishedInput) => Promise<ActionResult<{ published: boolean }>>;
}) {
  const { state, run, retry, saving } = useOperation(action);
  const canUnpublish = published && draft;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={published ? "default" : "secondary"}>{published ? "Published" : "Unpublished"}</Badge>
      {(!published || canUnpublish) && (
        <Button
          type="button"
          size="sm"
          variant={published ? "outline" : "default"}
          disabled={saving}
          onClick={() => void run({ tournamentId, slug, published: !published })}
        >
          {published ? "Unpublish" : "Publish"}
        </Button>
      )}
      <SaveStatus state={state} onRetry={retry} savedLabel={published ? "Published" : "Unpublished"} />
    </div>
  );
}
