import { existsSync } from "node:fs";
import path from "node:path";
import { createObjectStore, storageConfigFromEnv, type ObjectStore } from "../storage";

/**
 * The bucket image tests write to: the S3-compatible server from docker-compose.yml (`pnpm db:up`), or
 * CI's, configured with the same variables the app uses (ENDPOINT, BUCKET, ...) from the environment
 * or the root .env. Tests write only under new random keys and delete what they check.
 */
function loadStore(): ObjectStore {
  const rootEnv = path.resolve(import.meta.dirname, "../../../../../.env");
  if (!process.env.ENDPOINT && existsSync(rootEnv)) process.loadEnvFile(rootEnv);
  return createObjectStore(storageConfigFromEnv());
}

export const testStore: ObjectStore = loadStore();

/** Reads a whole object, or null if it isn't there. */
export async function readObject(key: string): Promise<Buffer | null> {
  const object = await testStore.get(key);
  return object ? Buffer.from(await new Response(object.body).arrayBuffer()) : null;
}
