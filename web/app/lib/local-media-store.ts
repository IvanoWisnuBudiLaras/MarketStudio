// Local media: workspace branding stays in IndexedDB; product photos live on the server.
// Branding is scoped per accountId + workspaceId so each account/workspace remains isolated.

import { api } from "../client";

const DB_NAME = "marketstudio_local_media_v1";
const DB_VERSION = 1;
const STORE_BRANDING = "workspace_branding";
const STORE_PHOTOS = "offering_photos";

export interface WorkspaceBranding {
  logoDataUrl?: string;
  motto?: string;
  description?: string;
  updatedAt: string;
}

export interface OfferingPhotoRecord {
  dataUrl: string;
  updatedAt: string;
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia di browser ini."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BRANDING)) {
        db.createObjectStore(STORE_BRANDING);
      }
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka penyimpanan media lokal."));
  });
}

function brandingKey(accountId: string, workspaceId: string) {
  return `${accountId}:${workspaceId}`;
}


export async function readImageFile(file: File): Promise<string> {
  const allowed = ["image/png", "image/jpeg", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Format gambar harus PNG, JPG, atau WebP.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Ukuran file gambar maksimal 5 MB.");
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.readAsDataURL(file);
  });
}

export async function compressImageFile(file: File, maxDim = 400): Promise<string> {
  const dataUrl = await readImageFile(file);

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("File gambar tidak dapat dimuat."));
    image.src = dataUrl;
  });

  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return dataUrl;
  }
  ctx.drawImage(img, 0, 0, width, height);
  // Preserve transparency for PNG/WebP, use WebP when supported
  const outType = file.type === "image/png" ? "image/png" : "image/webp";
  return canvas.toDataURL(outType, 0.85);
}

export async function getWorkspaceBranding(accountId: string, workspaceId: string): Promise<WorkspaceBranding | null> {
  try {
    const db = await openMediaDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BRANDING, "readonly");
      const req = tx.objectStore(STORE_BRANDING).get(brandingKey(accountId, workspaceId));
      req.onsuccess = () => resolve((req.result as WorkspaceBranding | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveWorkspaceBranding(
  accountId: string,
  workspaceId: string,
  branding: { logoDataUrl?: string; motto?: string; description?: string },
): Promise<WorkspaceBranding> {
  const db = await openMediaDb();
  const record: WorkspaceBranding = {
    logoDataUrl: branding.logoDataUrl || undefined,
    motto: branding.motto?.trim() || undefined,
    description: branding.description?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BRANDING, "readwrite");
    tx.objectStore(STORE_BRANDING).put(record, brandingKey(accountId, workspaceId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan branding usaha."));
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("marketstudio:branding-updated"));
  }
  return record;
}

export interface OfferingPhotoInput {
  original: string;
  preview: string;
}

interface ServerOfferingPhoto {
  offering_id: string;
  preview_data_url: string;
  updated_at: string;
}

async function fetchServerPhotos(token: string, workspaceId: string): Promise<Record<string, string>> {
  const result = await api<{ items: ServerOfferingPhoto[] }>(`workspaces/${workspaceId}/offerings/photos`, token);
  const map: Record<string, string> = {};
  for (const item of result.items ?? []) map[item.offering_id] = item.preview_data_url;
  return map;
}

// One-time best effort: move photos still stored in this browser to the server.
async function migrateLocalOfferingPhotos(
  token: string,
  workspaceId: string,
  serverPhotos: Record<string, string>,
): Promise<boolean> {
  let migrated = false;
  const db = await openMediaDb();
  const entries = await new Promise<Array<[string, OfferingPhotoRecord]>>((resolve, reject) => {
    const result: Array<[string, OfferingPhotoRecord]> = [];
    const req = db.transaction(STORE_PHOTOS, "readonly").objectStore(STORE_PHOTOS).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(result);
        return;
      }
      result.push([String(cursor.key), cursor.value as OfferingPhotoRecord]);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  for (const [key, value] of entries) {
    const parts = key.split(":");
    if (parts.length !== 3 || parts[1] !== workspaceId || !value?.dataUrl || serverPhotos[parts[2]]) continue;
    try {
      await setOfferingPhoto(token, workspaceId, parts[2], { original: value.dataUrl, preview: value.dataUrl });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PHOTOS, "readwrite");
        tx.objectStore(STORE_PHOTOS).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      migrated = true;
    } catch {
      // Leave the local copy in place if the server rejects it.
    }
  }
  return migrated;
}

export async function listOfferingPhotos(token: string, workspaceId: string): Promise<Record<string, string>> {
  const map = await fetchServerPhotos(token, workspaceId);
  try {
    if (await migrateLocalOfferingPhotos(token, workspaceId, map)) {
      return await fetchServerPhotos(token, workspaceId);
    }
  } catch {
    // Migration is best effort; server photos are already loaded.
  }
  return map;
}

export async function setOfferingPhoto(
  token: string,
  workspaceId: string,
  offeringId: string,
  photo: OfferingPhotoInput,
): Promise<void> {
  await api(
    `workspaces/${workspaceId}/offerings/${offeringId}/photo`,
    token,
    { original_data_url: photo.original, preview_data_url: photo.preview },
    undefined,
    "PUT",
  );
}

export async function deleteOfferingPhoto(token: string, workspaceId: string, offeringId: string): Promise<void> {
  await api(`workspaces/${workspaceId}/offerings/${offeringId}/photo`, token, undefined, undefined, "DELETE");
}

export async function setBulkOfferingPhotos(
  token: string,
  workspaceId: string,
  offeringIds: string[],
  photo: OfferingPhotoInput | null,
): Promise<void> {
  for (const offeringId of offeringIds) {
    if (photo) {
      await setOfferingPhoto(token, workspaceId, offeringId, photo);
    } else {
      await deleteOfferingPhoto(token, workspaceId, offeringId);
    }
  }
}
