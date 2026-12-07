import { createTitleInput, normalizeTitleName, type CreateTitleInput } from "@tournamentarc/shared";
import { InvalidInputError, RuleViolationError, TitleExistsError } from "./errors";
import { parseInput, type Db, type Tx } from "./operation";

export interface TitleListItem {
  id: string;
  name: string;
}

/**
 * Read-only, open to anyone. The list of Titles a new Tournament picks from
 * (docs/specs/ui-core.md §5.1), sorted by name. It starts from the seed (`pnpm db:seed`), and a site
 * admin can add to it (createTitle).
 */
export function listTitles(db: Db | Tx): Promise<TitleListItem[]> {
  return db.title.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
}

/** `SITE_ADMIN_DISCORD_IDS`: a comma-separated list of Discord user ids, as ids. Ignores blanks. */
export function siteAdminDiscordIds(env: Record<string, string | undefined> = process.env): string[] {
  return (env.SITE_ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Whether the User signed in with one of `adminDiscordIds`. Site admins are the Discord users named
 * in the environment (`SITE_ADMIN_DISCORD_IDS`), since Discord is the only way to sign in.
 */
export async function isSiteAdmin(
  db: Db | Tx,
  userId: string,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<boolean> {
  if (adminDiscordIds.length === 0) return false;
  const account = await db.account.findFirst({
    where: { userId, providerId: "discord", accountId: { in: [...adminDiscordIds] } },
    select: { id: true },
  });
  return account !== null;
}

/**
 * A site admin adds a Title that isn't in the list yet (ui-core spec §5.1). Anyone else gets a
 * RuleViolationError (NOT_SITE_ADMIN), before their input is looked at. A name that matches an
 * existing Title once case, accents, spacing and punctuation are ignored ("tekken8" for "Tekken 8")
 * is refused with TitleExistsError, which carries the existing Title to use instead.
 */
export async function createTitle(
  db: Db,
  actingUserId: string,
  input: CreateTitleInput,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<TitleListItem> {
  if (!(await isSiteAdmin(db, actingUserId, adminDiscordIds))) {
    throw new RuleViolationError("NOT_SITE_ADMIN", "Only a site admin can add a Title");
  }
  const { name } = parseInput(createTitleInput, input);
  if (!/[\p{L}\p{N}]/u.test(name)) {
    throw new InvalidInputError([{ path: ["name"], message: "Use letters or digits in the name" }]);
  }
  const wanted = normalizeTitleName(name);

  return db.$transaction(async (tx) => {
    // The database only keeps exact names unique, so adding Titles one at a time is what stops two
    // admins adding "Tekken 8" and "tekken8" together. Released when the transaction ends.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('title-create'))`;
    const existing = (await listTitles(tx)).find((t) => normalizeTitleName(t.name) === wanted);
    if (existing) throw new TitleExistsError(existing);
    return tx.title.create({ data: { name }, select: { id: true, name: true } });
  });
}
