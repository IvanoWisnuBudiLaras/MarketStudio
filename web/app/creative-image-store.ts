"use client";

export type ImageSize = "512x512" | "1024x1024" | "1024x1536" | "1536x1024" | "1200x800";

export type PosterStyle = "studio" | "illustration";

export type StoredCreativeImage = {
  id: string;
  accountId: string;
  workspaceId: string;
  offeringId?: string;
  posterStyle?: PosterStyle;
  prompt: string;
  size: ImageSize;
  model: string;
  provider: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  dataUrl: string;
  createdAt: string;
  archived?: boolean;
  archiveHistory?: { action: "archive" | "restore"; reason: string; at: string }[];
};

const DB_NAME = "marketstudio_creative_artifacts";
const DB_VERSION = 1;
const STORE_NAME = "images";
const PARTITION_INDEX = "by_partition";
const SAFE_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeImageDataUrl(value: unknown): value is string {
  return typeof value === "string" && SAFE_DATA_URL_RE.test(value.trim());
}

function openImageDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB tidak tersedia pada browser ini."));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(STORE_NAME)
        ? req.transaction!.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: "id" });
      if (!store.indexNames.contains(PARTITION_INDEX)) {
        store.createIndex(PARTITION_INDEX, ["accountId", "workspaceId"], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka penyimpanan gambar lokal."));
  });
}

export async function listCreativeImages(
  accountId: string,
  workspaceId: string,
): Promise<StoredCreativeImage[]> {
  if (!accountId || !workspaceId) return [];
  const db = await openImageDb();
  try {
    return await new Promise<StoredCreativeImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const index = store.index(PARTITION_INDEX);
      const req = index.getAll(IDBKeyRange.only([accountId, workspaceId]));
      req.onsuccess = () => {
        const raw = Array.isArray(req.result) ? req.result : [];
        const items = raw
          .filter(
            (item): item is StoredCreativeImage =>
              !!item &&
              typeof item === "object" &&
              item.accountId === accountId &&
              item.workspaceId === workspaceId &&
              isSafeImageDataUrl(item.dataUrl),
          )
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        resolve(items);
      };
      req.onerror = () => reject(req.error ?? new Error("Gagal memuat gambar lokal."));
    });
  } finally {
    db.close();
  }
}

export async function saveCreativeImage(record: StoredCreativeImage): Promise<StoredCreativeImage> {
  if (!record.accountId || !record.workspaceId) {
    throw new Error("Identitas akun dan ruang kerja wajib tersedia untuk menyimpan gambar.");
  }
  if (!isSafeImageDataUrl(record.dataUrl)) {
    throw new Error("Format gambar tidak valid untuk disimpan.");
  }
  const db = await openImageDb();
  try {
    return await new Promise<StoredCreativeImage>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan gambar ke IndexedDB."));
      tx.onabort = () => reject(tx.error ?? new Error("Penyimpanan gambar dibatalkan."));
    });
  } finally {
    db.close();
  }
}

export async function setCreativeImageArchived(
  id: string,
  accountId: string,
  workspaceId: string,
  archived: boolean,
  reason: string,
): Promise<StoredCreativeImage> {
  const cleanReason = reason.trim();
  if (!id || !accountId || !workspaceId || !cleanReason || cleanReason.length > 500) {
    throw new Error("Alasan wajib diisi, maksimal 500 karakter.");
  }
  const db = await openImageDb();
  try {
    return await new Promise<StoredCreativeImage>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      let updated: StoredCreativeImage | undefined;
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCreativeImage | undefined;
        if (!existing || existing.accountId !== accountId || existing.workspaceId !== workspaceId) {
          tx.abort();
          return;
        }
        updated = { ...existing, archived, archiveHistory: [...(Array.isArray(existing.archiveHistory) ? existing.archiveHistory : []), {
          action: archived ? "archive" : "restore", reason: cleanReason, at: new Date().toISOString(),
        }] };
        store.put(updated);
      };
      tx.oncomplete = () => updated ? resolve(updated) : reject(new Error("Gambar tidak ditemukan."));
      tx.onerror = () => reject(tx.error ?? new Error("Gagal mengubah arsip gambar lokal."));
      tx.onabort = () => reject(tx.error ?? new Error("Gambar tidak ditemukan atau akses ditolak."));
    });
  } finally {
    db.close();
  }
}
