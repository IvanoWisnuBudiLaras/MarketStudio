import type { SavedArtifact, WorkspaceTab } from "./types";

export const ARTIFACTS_DB_NAME = "marketstudio_intelligence_artifacts";
export const ARTIFACTS_DB_VERSION = 2;
export const ARTIFACTS_STORE_NAME = "artifacts";
export const TABS_STORE_NAME = "workspace_tabs";

export function getArtifactPartitionKey(accountId: string, workspaceId: string): string | null {
  const safeAccount = accountId.trim();
  const safeWorkspace = workspaceId.trim();
  if (!safeAccount || !safeWorkspace) return null;
  return `${safeAccount}::${safeWorkspace}`;
}

function isSavedArtifactRecord(val: unknown): val is SavedArtifact {
  if (!val || typeof val !== "object") return false;
  const rec = val as Record<string, unknown>;
  return typeof rec.id === "string" && typeof rec.accountKey === "string" && typeof rec.type === "string";
}

function isLegacyTabContainerRecord(val: unknown): val is { workspaceId: string; tabs: WorkspaceTab[] } {
  if (!val || typeof val !== "object") return false;
  const rec = val as Record<string, unknown>;
  return typeof rec.workspaceId === "string" && Array.isArray(rec.tabs);
}

export function upgradeArtifactsDatabase(db: IDBDatabase, tx: IDBTransaction | null): void {
  if (!db.objectStoreNames.contains(TABS_STORE_NAME)) {
    db.createObjectStore(TABS_STORE_NAME, { keyPath: "partitionKey" });
  }

  if (!db.objectStoreNames.contains(ARTIFACTS_STORE_NAME)) {
    const store = db.createObjectStore(ARTIFACTS_STORE_NAME, { keyPath: "id" });
    store.createIndex("accountKey", "accountKey", { unique: false });
    return;
  }

  if (!tx) return;
  const existingStore = tx.objectStore(ARTIFACTS_STORE_NAME);
  if (existingStore.keyPath === "id") {
    if (!existingStore.indexNames.contains("accountKey")) {
      existingStore.createIndex("accountKey", "accountKey", { unique: false });
    }
    return;
  }

  // Migrate conflicting v1 schema (keyPath: "workspaceId") without losing any saved records
  const getAllReq = existingStore.getAll();
  getAllReq.onsuccess = () => {
    const rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
    const tabsStore = tx.objectStore(TABS_STORE_NAME);
    const preservedArtifacts: SavedArtifact[] = [];

    for (const row of rows) {
      if (isLegacyTabContainerRecord(row) && row.tabs.length > 0) {
        tabsStore.put({ partitionKey: row.workspaceId, tabs: row.tabs });
      }
      if (isSavedArtifactRecord(row)) {
        preservedArtifacts.push(row);
      }
    }

    db.deleteObjectStore(ARTIFACTS_STORE_NAME);
    const nextStore = db.createObjectStore(ARTIFACTS_STORE_NAME, { keyPath: "id" });
    nextStore.createIndex("accountKey", "accountKey", { unique: false });
    for (const artifact of preservedArtifacts) {
      nextStore.put(artifact);
    }
  };
}

function openArtifactsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB tidak tersedia."));
      return;
    }
    const req = window.indexedDB.open(ARTIFACTS_DB_NAME, ARTIFACTS_DB_VERSION);
    req.onupgradeneeded = () => {
      upgradeArtifactsDatabase(req.result, req.transaction);
    };
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error("Tutup tab MarketStudio lama untuk memperbarui penyimpanan lokal."));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB."));
  });
}

async function transaction<T>(
  name: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, tx: IDBTransaction) => IDBRequest<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const db = await openArtifactsDb();
  try {
    signal?.throwIfAborted();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      const abort = () => tx.abort();
      signal?.addEventListener("abort", abort, { once: true });
      let request: IDBRequest<T>;
      tx.oncomplete = () => {
        signal?.removeEventListener("abort", abort);
        resolve(request.result);
      };
      tx.onabort = () => {
        signal?.removeEventListener("abort", abort);
        reject(tx.error ?? signal?.reason ?? new Error("Transaksi penyimpanan lokal dibatalkan."));
      };
      try {
        request = operation(tx.objectStore(name), tx);
      } catch (failure) {
        tx.abort();
        reject(failure);
      }
    });
  } finally {
    db.close();
  }
}

export async function listArtifacts(accountKey: string, signal?: AbortSignal): Promise<SavedArtifact[]> {
  if (!accountKey.trim()) return [];
  const items = await transaction<SavedArtifact[]>(ARTIFACTS_STORE_NAME, "readonly", (store) =>
    store.index("accountKey").getAll(accountKey), signal);
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function mutateArtifact(
  id: string, accountKey: string, operation: (store: IDBObjectStore) => void, signal?: AbortSignal,
): Promise<void> {
  if (!accountKey.trim()) throw new Error("Ruang penyimpanan artefak tidak valid.");
  await transaction(ARTIFACTS_STORE_NAME, "readwrite", (store, tx) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const existing = request.result as SavedArtifact | undefined;
      if (existing && existing.accountKey !== accountKey) {
        tx.abort();
        return;
      }
      operation(store);
    };
    return request;
  }, signal);
}

export function saveArtifact(artifact: SavedArtifact, signal?: AbortSignal): Promise<void> {
  return mutateArtifact(artifact.id, artifact.accountKey, (store) => store.put(artifact), signal);
}

export function deleteArtifact(id: string, accountKey: string, signal?: AbortSignal): Promise<void> {
  return mutateArtifact(id, accountKey, (store) => store.delete(id), signal);
}

export async function loadWorkspaceTabs(partitionKey: string, signal?: AbortSignal): Promise<WorkspaceTab[]> {
  if (!partitionKey.trim()) return [];
  const result = await transaction<{ tabs?: WorkspaceTab[] } | undefined>(
    TABS_STORE_NAME, "readonly", (store) => store.get(partitionKey), signal,
  );
  return Array.isArray(result?.tabs) ? result.tabs : [];
}

export async function saveWorkspaceTabs(partitionKey: string, tabs: WorkspaceTab[], signal?: AbortSignal): Promise<void> {
  if (!partitionKey.trim()) return;
  await transaction(TABS_STORE_NAME, "readwrite", (store) => store.put({ partitionKey, tabs }), signal);
}
