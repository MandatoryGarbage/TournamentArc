import type { ZodType } from "zod";

/** A required field that's still empty, as it reads in "Add a name and a start date to continue". */
export interface Missing {
  /** What to add, with its article: "a name", "a start date". */
  what: string;
  missing: boolean;
}

/** "a", "a and b", "a, b and c". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * Why a form can't be submitted yet, or `null` when it can: the first thing is the required fields still
 * empty ("Add a name and a start date to continue"), then the first problem the server's own schema finds
 * in `input` (the shared zod schema the Server Action parses with), so the form never enables Submit for
 * something the server refuses, nor disables it for something it accepts.
 */
export function submitBlocker({
  required = [],
  schema,
  input,
}: {
  required?: Missing[];
  schema?: ZodType;
  input?: unknown;
}): string | null {
  const empty = required.filter((r) => r.missing).map((r) => r.what);
  if (empty.length > 0) return `Add ${joinList(empty)} to continue`;
  if (schema) {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return parsed.error.issues[0]?.message ?? "Fix the form to continue";
  }
  return null;
}
