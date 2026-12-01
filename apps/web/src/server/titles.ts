import type { Db } from "./operation";

export interface TitleListItem {
  id: string;
  name: string;
}

/**
 * Read-only, open to anyone. The fixed list of Titles a new Tournament picks from
 * (docs/specs/ui-core.md §5.1), sorted by name. The list comes from the seed (`pnpm db:seed`).
 */
export function listTitles(db: Db): Promise<TitleListItem[]> {
  return db.title.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
}
