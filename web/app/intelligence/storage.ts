import type { SavedArtifact } from "./types";

const DB_NAME = "marketstudio_intelligence_artifacts";
const DB_VERSION = 1;
const STORE_NAME = "artifacts";

function openArtifactsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB tidak tersedia."));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("accountKey", "accountKey", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB."));
  });
}

export async function listArtifacts(accountKey: string): Promise<SavedArtifact[]> {
  try {
    const db = await openArtifactsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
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
  const db = await openArtifactsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(artifact);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function deleteArtifact(id: string, accountKey?: string): Promise<void> {
  const db = await openArtifactsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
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
