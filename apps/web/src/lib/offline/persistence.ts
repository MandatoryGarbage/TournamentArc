import type { QueueOwner } from "./store";
import type { QueuedReport } from "./types";

// Where the offline queue is kept between page loads (ui-core §6.9, ADR-0003): IndexedDB, one record
// per Tournament and owner. The store talks to the `QueuePersistence` interface, so it stays testable
// without a browser database.

/** What is saved: the reports that aren't confirmed yet, and the User who entered them. */
export interface StoredQueue {
  tournamentId: string;
  owner: QueueOwner;
  queue: QueuedReport[];
  savedAt: number;
}

export interface QueuePersistence {
  /** The saved queue for this Tournament and owner, or `null`. Never rejects: a broken database reads as empty. */
  load(): Promise<StoredQueue | null>;
  /** Replaces the saved queue; `null` removes it. Never rejects: a failed write must not break reporting. */
  save(stored: StoredQueue | null): Promise<void>;
}

const DB_NAME = "tournamentarc-offline";
const STORE = "queues";

const keyFor = (tournamentId: string, ownerId: string): [string, string] => [tournamentId, ownerId];

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("blocked"));
  });
}

/** Resolves with the request's result once its transaction has committed. */
function done(request: IDBRequest, tx: IDBTransaction): Promise<unknown> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * The browser's IndexedDB. Records are keyed by `[tournamentId, ownerId]`, so one User's queue is
 * never overwritten or cleared by another's, and `load` only ever finds its own. Without IndexedDB
 * (a private mode that blocks it, say) it saves nothing and the queue stays in memory only.
 */
export function indexedDbPersistence(
  tournamentId: string,
  ownerId: string,
  factory: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB,
): QueuePersistence {
  const key = keyFor(tournamentId, ownerId);
  return {
    async load() {
      if (!factory) return null;
      try {
        const db = await open(factory);
        try {
          const tx = db.transaction(STORE, "readonly");
          const found = (await done(tx.objectStore(STORE).get(key), tx)) as StoredQueue | undefined;
          return found ?? null;
        } finally {
          db.close();
        }
      } catch {
        return null;
      }
    },
    async save(stored) {
      if (!factory) return;
      try {
        const db = await open(factory);
        try {
          const tx = db.transaction(STORE, "readwrite");
          const store = tx.objectStore(STORE);
          await done(stored ? store.put(stored, key) : store.delete(key), tx);
        } finally {
          db.close();
        }
      } catch {
        // Nothing to do: the queue is still in memory.
      }
    },
  };
}

/** For tests: a record kept in memory, as `indexedDbPersistence` keeps it per Tournament and owner. */
export function memoryPersistence(
  initial: StoredQueue | null = null,
): QueuePersistence & { current: () => StoredQueue | null } {
  let current = initial;
  return {
    current: () => current,
    load: async () => current,
    save: async (stored) => {
      current = stored;
    },
  };
}
