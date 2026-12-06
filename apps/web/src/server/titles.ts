import { Prisma } from "@tournamentarc/db";
import { createTitleInput, normalizeTitleName, type CreateTitleInput } from "@tournamentarc/shared";
import { InvalidInputError, RuleViolationError, TitleExistsError } from "./errors";
import { parseInput, type Db } from "./operation";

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
  db: Db,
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
 * RuleViolationError (NOT_SITE_ADMIN). A name that matches an existing Title once case, accents,
 * spacing and punctuation are ignored ("tekken8" for "Tekken 8") is refused with TitleExistsError,
 * which carries the existing Title to use instead.
 */
export async function createTitle(
  db: Db,
  actingUserId: string,
  input: CreateTitleInput,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<TitleListItem> {
  const { name } = parseInput(createTitleInput, input);
  if (!(await isSiteAdmin(db, actingUserId, adminDiscordIds))) {
    throw new RuleViolationError("NOT_SITE_ADMIN", "Only a site admin can add a Title");
  }

  const wanted = normalizeTitleName(name);
  if (wanted === "") {
    throw new InvalidInputError([{ path: ["name"], message: "Use letters or digits in the name" }]);
  }
  const findSimilar = async () =>
    (await listTitles(db)).find((t) => normalizeTitleName(t.name) === wanted) ?? null;

  const existing = await findSimilar();
  if (existing) throw new TitleExistsError(existing);
  try {
    return await db.title.create({ data: { name }, select: { id: true, name: true } });
  } catch (error) {
    // The same name was added between the check and the insert.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await findSimilar();
      if (raced) throw new TitleExistsError(raced);
    }
    throw error;
  }
}
