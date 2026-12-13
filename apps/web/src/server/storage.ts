import {
  DeleteObjectsCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

// The bucket uploaded images live in (ADR-0006): a Railway Storage Bucket in hosted environments, an
// S3-compatible server from docker-compose.yml locally and in CI. The AWS SDK talks to either, so the
// same code would work against AWS S3.

/** What the app needs from the bucket. Tests and the purge job use the same interface. */
export interface ObjectStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The object, or null if there is none under that key. */
  get(key: string): Promise<StoredObject | null>;
  /** Deletes every key. A key that isn't there is not an error. */
  delete(keys: readonly string[]): Promise<void>;
}

export interface StoredObject {
  body: ReadableStream<Uint8Array>;
  contentType: string | undefined;
  contentLength: number | undefined;
}

export interface StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** `bucket` in the path (`host/bucket/key`) instead of the host (`bucket.host/key`). Local servers need it. */
  forcePathStyle: boolean;
}

/**
 * The bucket's settings from the variables Railway gives a bucket (`ENDPOINT`, `BUCKET`,
 * `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, `REGION`), plus an optional `FORCE_PATH_STYLE` (see usesPathStyle).
 * Throws naming the missing ones.
 */
export function storageConfigFromEnv(env: Record<string, string | undefined> = process.env): StorageConfig {
  const missing = ["ENDPOINT", "BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"].filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Image storage isn't set up: ${missing.join(", ")} not set. See .env.example.`);
  }
  return {
    endpoint: env.ENDPOINT!,
    bucket: env.BUCKET!,
    accessKeyId: env.ACCESS_KEY_ID!,
    secretAccessKey: env.SECRET_ACCESS_KEY!,
    region: env.REGION || "auto",
    forcePathStyle: usesPathStyle(env.ENDPOINT!, env.FORCE_PATH_STYLE),
  };
}

/**
 * Whether to address the bucket by path. `FORCE_PATH_STYLE` says so outright (true or false). Without
 * it, a local server (`localhost` or an IP address) gets path style, since `bucket.localhost` doesn't
 * resolve, and anything else, such as Railway's endpoint, gets the bucket in the host name.
 */
function usesPathStyle(endpoint: string, setting: string | undefined): boolean {
  const explicit = setting?.trim().toLowerCase();
  if (explicit === "true" || explicit === "false") return explicit === "true";
  const { hostname } = new URL(endpoint);
  return hostname === "localhost" || /^[\d.]+$/.test(hostname) || hostname.includes(":");
}

export function createObjectStore(config: StorageConfig): ObjectStore {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // S3-compatible servers don't all accept the checksums the SDK adds by default.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const Bucket = config.bucket;

  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },

    async get(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!object.Body) return null;
        return {
          body: object.Body.transformToWebStream() as ReadableStream<Uint8Array>,
          contentType: object.ContentType,
          contentLength: object.ContentLength,
        };
      } catch (error) {
        if (error instanceof NoSuchKey) return null;
        throw error;
      }
    },

    async delete(keys) {
      // DeleteObjects takes at most 1000 keys.
      for (let i = 0; i < keys.length; i += 1000) {
        const Objects = keys.slice(i, i + 1000).map((Key) => ({ Key }));
        const result = await client.send(
          new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }),
        );
        if (result.Errors?.length) {
          const first = result.Errors[0]!;
          throw new Error(`Could not delete ${result.Errors.length} objects: ${first.Key}: ${first.Message}`);
        }
      }
    },
  };
}

const globalForStore = globalThis as typeof globalThis & { tournamentArcObjectStore?: ObjectStore };

/** The app's bucket, created on first use so building the app doesn't need its variables. */
export function getObjectStore(): ObjectStore {
  globalForStore.tournamentArcObjectStore ??= createObjectStore(storageConfigFromEnv());
  return globalForStore.tournamentArcObjectStore;
}
