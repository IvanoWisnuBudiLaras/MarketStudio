// Per-account + per-workspace IndexedDB document store (max 5 MB per file).
// Strictly client-local until a server-side document vault endpoint exists.

export type BusinessDocCategory =
  | "legalitas_nib"
  | "npwp"
  | "perizinan"
  | "sertifikasi"
  | "kontrak"
  | "perpajakan"
  | "administratif";

export const BUSINESS_DOC_CATEGORY_LABELS: Record<BusinessDocCategory, string> = {
  legalitas_nib: "Legalitas & NIB",
  npwp: "NPWP Usaha",
  perizinan: "Perizinan",
  sertifikasi: "Sertifikasi (Halal/BPOM/PIRT)",
  kontrak: "Kontrak & Perjanjian",
  perpajakan: "Dokumen Perpajakan",
  administratif: "Arsip Administratif",
};

export const MAX_BUSINESS_DOC_BYTES = 5 * 1024 * 1024;

export interface BusinessDocumentRecord {
  id: string;
  partitionKey: string;
  name: string;
  category: BusinessDocCategory;
  docNumber?: string;
  expiresAt?: string;
  notes?: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedAt: string;
}

const DB_NAME = "marketstudio_business_docs_v1";
const DB_VERSION = 1;
const STORE_DOCS = "documents";

function makePartition(accountId: string, workspaceId: string): string {
  return `${accountId}:${workspaceId}`;
}

function openDocsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia di browser ini."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        const store = db.createObjectStore(STORE_DOCS, { keyPath: "id" });
        store.createIndex("by_partition", "partitionKey", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka brankas dokumen."));
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Gagal membaca file dokumen."));
    reader.readAsDataURL(file);
  });
}

export async function listBusinessDocuments(
  accountId: string,
  workspaceId: string,
): Promise<BusinessDocumentRecord[]> {
  if (!accountId || !workspaceId) return [];
  try {
    const db = await openDocsDb();
    const partition = makePartition(accountId, workspaceId);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DOCS, "readonly");
      const idx = tx.objectStore(STORE_DOCS).index("by_partition");
      const req = idx.getAll(partition);
      req.onsuccess = () => {
        const items = (req.result as BusinessDocumentRecord[] | undefined) ?? [];
        items.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveBusinessDocument(
  accountId: string,
  workspaceId: string,
  file: File,
  meta: {
    name: string;
    category: BusinessDocCategory;
    docNumber?: string;
    expiresAt?: string;
    notes?: string;
  },
): Promise<BusinessDocumentRecord> {
  if (!accountId || !workspaceId) {
    throw new Error("Pilih ruang kerja usaha terlebih dahulu.");
  }
  if (file.size <= 0) {
    throw new Error("File kosong tidak dapat diunggah.");
  }
  if (file.size > MAX_BUSINESS_DOC_BYTES) {
    throw new Error("Ukuran file maksimal 5 MB.");
  }

  const dataUrl = await readFileAsDataUrl(file);
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `doc_${crypto.randomUUID()}`
      : `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const record: BusinessDocumentRecord = {
    id,
    partitionKey: makePartition(accountId, workspaceId),
    name: meta.name.trim() || file.name,
    category: meta.category,
    docNumber: meta.docNumber?.trim() || undefined,
    expiresAt: meta.expiresAt?.trim() || undefined,
    notes: meta.notes?.trim() || undefined,
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    dataUrl,
    uploadedAt: new Date().toISOString(),
  };

  const db = await openDocsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, "readwrite");
    tx.objectStore(STORE_DOCS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan dokumen usaha."));
  });

  return record;
}

export async function deleteBusinessDocument(
  accountId: string,
  workspaceId: string,
  docId: string,
): Promise<void> {
  if (!accountId || !workspaceId || !docId) return;
  const partition = makePartition(accountId, workspaceId);
  const db = await openDocsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, "readwrite");
    const store = tx.objectStore(STORE_DOCS);
    const getReq = store.get(docId);
    getReq.onsuccess = () => {
      const existing = getReq.result as BusinessDocumentRecord | undefined;
      if (existing && existing.partitionKey === partition) {
        store.delete(docId);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Gagal menghapus dokumen."));
  });
}
