// `pnpm --filter @tournamentarc/db delete-user <User id or email> [--apply] [--leave-without-admin]`
// A dry run unless --apply is given. Runbook: "Deleting a User's account" in docs/deployment.md.
import { parseArgs } from "node:util";
import { deleteUser, describePlan, planUserDeletion, SoleAdminError } from "./delete-user";
import { createPrismaClient } from "./index";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    apply: { type: "boolean", default: false },
    "leave-without-admin": { type: "boolean", default: false },
  },
});
const who = positionals[0];
const databaseUrl = process.env.DATABASE_URL;
if (!who || positionals.length > 1) {
  console.error("Usage: delete-user <User id or email> [--apply] [--leave-without-admin]");
  process.exit(2);
}
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(2);
}

const db = createPrismaClient(databaseUrl);
try {
  const user = await db.user.findFirst({ where: { OR: [{ id: who }, { email: who }] } });
  if (!user) {
    console.error(`No User with id or email "${who}". Nothing changed.`);
    process.exit(1);
  }
  const url = new URL(databaseUrl);
  console.log(`Database: ${url.host}${url.pathname}`);

  if (!values.apply) {
    const plan = await planUserDeletion(db, user.id);
    console.log(describePlan(plan!).join("\n"));
    console.log("\nDry run: nothing changed. Run again with --apply to do it.");
    if (plan!.soleAdminOf.length > 0 && !values["leave-without-admin"]) process.exitCode = 1;
  } else {
    const plan = await deleteUser(db, user.id, { leaveWithoutAdmin: values["leave-without-admin"] });
    console.log(describePlan(plan!).join("\n"));
    console.log("\nDone.");
  }
} catch (error) {
  if (error instanceof SoleAdminError) {
    console.error(`${error.message}\nNothing changed.`);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
