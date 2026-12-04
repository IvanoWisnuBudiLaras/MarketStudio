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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB."));
  });
}

export async function listArtifacts(accountKey: string): Promise<SavedArtifact[]> {
  if (!accountKey.trim()) return [];
  try {
    const db = await openArtifactsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(ARTIFACTS_STORE_NAME, "readonly");
      const store = tx.objectStore(ARTIFACTS_STORE_NAME);
      const index = store.index("accountKey");
      const req = index.getAll(accountKey);
      req.onsuccess = () => {
        const items = (req.result as SavedArtifact[]) ?? [];
        items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveArtifact(artifact: SavedArtifact): Promise<void> {
  if (!artifact.accountKey.trim()) return;
  const db = await openArtifactsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ARTIFACTS_STORE_NAME, "readwrite");
      const store = tx.objectStore(ARTIFACTS_STORE_NAME);
      store.put(artifact);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan artefak."));
      tx.onabort = () => reject(tx.error ?? new Error("Penyimpanan artefak dibatalkan."));
    });
  } finally {
    db.close();
  }
}

export async function deleteArtifact(id: string, accountKey?: string): Promise<void> {
  const db = await openArtifactsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARTIFACTS_STORE_NAME, "readwrite");
    const store = tx.objectStore(ARTIFACTS_STORE_NAME);
    if (!accountKey) {
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      return;
    }
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as { accountKey?: string } | undefined;
      if (existing && existing.accountKey && existing.accountKey !== accountKey) {
        resolve();
        return;
      }
      const delReq = store.delete(id);
      delReq.onsuccess = () => resolve();
      delReq.onerror = () => reject(delReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

export async function loadWorkspaceTabs(partitionKey: string): Promise<WorkspaceTab[]> {
  if (!partitionKey.trim()) return [];
  try {
    const db = await openArtifactsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TABS_STORE_NAME, "readonly");
      const store = tx.objectStore(TABS_STORE_NAME);
      const req = store.get(partitionKey);
      req.onsuccess = () => {
        const result = req.result as { tabs?: WorkspaceTab[] } | undefined;
        resolve(Array.isArray(result?.tabs) ? result.tabs : []);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveWorkspaceTabs(partitionKey: string, tabs: WorkspaceTab[]): Promise<void> {
  if (!partitionKey.trim()) return;
  try {
    const db = await openArtifactsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TABS_STORE_NAME, "readwrite");
      const store = tx.objectStore(TABS_STORE_NAME);
      const req = store.put({ partitionKey, tabs });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage errors for open-tab convenience state
  }
}
