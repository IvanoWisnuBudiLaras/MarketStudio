"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, Eye, FileText, Info, Plus, Search, Trash2, Upload, X } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "../notifications/notification-store";
import {
  BUSINESS_DOC_CATEGORY_LABELS,
  deleteBusinessDocument,
  listBusinessDocuments,
  saveBusinessDocument,
  type BusinessDocCategory,
  type BusinessDocumentRecord,
} from "../lib/business-documents-store";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getExpiryMeta(expiresAt?: string): { label: string; tone: "neutral" | "ok" | "warn" | "danger" } {
  if (!expiresAt) return { label: "Tidak kedaluwarsa", tone: "neutral" };
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return { label: expiresAt, tone: "neutral" };
  const diffDays = Math.ceil((target - Date.now()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return { label: "Kedaluwarsa", tone: "danger" };
  if (diffDays <= 30) return { label: `${diffDays} hari lagi`, tone: "warn" };
  return { label: `Berlaku s.d. ${expiresAt}`, tone: "ok" };
}

export function BusinessDocumentsSection({
  actorId,
  workspaceId,
  workspaceName,
}: {
  actorId: string;
  workspaceId?: string;
  workspaceName?: string;
}) {
  const { pushToast } = useToast();
  const [docs, setDocs] = useState<BusinessDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [catFilter, setCatFilter] = useState<"all" | BusinessDocCategory>("all");
  const [query, setQuery] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<BusinessDocumentRecord | null>(null);

  const [docName, setDocName] = useState("");
  const [docCat, setDocCat] = useState<BusinessDocCategory>("legalitas_nib");
  const [docNumber, setDocNumber] = useState("");
  const [docExpires, setDocExpires] = useState("");
  const [docNotes, setDocNotes] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadErr, setUploadErr] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!actorId || !workspaceId) {
      setDocs([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    listBusinessDocuments(actorId, workspaceId).then((items) => {
      if (active) {
        setDocs(items);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [actorId, workspaceId]);

  useEffect(() => {
    if (!previewDoc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewDoc(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewDoc]);

  if (!workspaceId) {
    return (
      <div className="ms-sheet p-6 text-center">
        <p className="text-sm font-semibold m-0">Belum ada ruang kerja usaha aktif.</p>
        <p className="text-xs text-[var(--text-muted)] m-0 mt-1">
          Buat atau pilih usaha terlebih dahulu di tab Akun Pribadi untuk menyimpan dokumen legalitas dan perizinan.
        </p>
      </div>
    );
  }

  const filtered = docs.filter((d) => {
    if (catFilter !== "all" && d.category !== catFilter) return false;
    if (query.trim()) {
      const hay = `${d.name} ${d.docNumber ?? ""} ${d.notes ?? ""}`.toLowerCase();
      if (!hay.includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!docFile || !workspaceId || uploading) return;
    setUploading(true);
    setUploadErr("");
    try {
      const saved = await saveBusinessDocument(actorId, workspaceId, docFile, {
        name: docName.trim() || docFile.name,
        category: docCat,
        docNumber: docNumber.trim(),
        expiresAt: docExpires.trim(),
        notes: docNotes.trim(),
      });
      setDocs((prev) => [saved, ...prev]);
      setUploadOpen(false);
      setDocName("");
      setDocNumber("");
      setDocExpires("");
      setDocNotes("");
      setDocFile(null);
      pushToast(`Dokumen "${saved.name}" disimpan ke brankas lokal.`, "success");
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "Gagal menyimpan dokumen.");
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(doc: BusinessDocumentRecord) {
    if (!workspaceId) return;
    await deleteBusinessDocument(actorId, workspaceId, doc.id);
    setDocs((prev) => prev.filter((item) => item.id !== doc.id));
    if (previewDoc?.id === doc.id) setPreviewDoc(null);
    pushToast(`Dokumen "${doc.name}" dihapus.`, "info");
  }

  return (
    <div className="grid gap-4">
      <div className="ms-sheet p-5 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-base font-bold text-[var(--text-primary)]">
              Dokumen Usaha — {workspaceName || "Usaha Aktif"}
            </h2>
            <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
              Arsip legalitas (NIB, NPWP, izin edar, sertifikat halal, kontrak, dan dokumen pajak).
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} aria-hidden />}
            label={uploadOpen ? "Tutup Form Unggah" : "Unggah Dokumen"}
            onClick={() => setUploadOpen((v) => !v)}
          />
        </div>

        <div className="p-3 rounded-xl bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)] flex items-start gap-2">
          <Info size={15} className="shrink-0 mt-0.5" aria-hidden />
          <span>
            <strong>Penyimpanan Lokal Browser (IndexedDB):</strong> Dokumen disimpan terisolasi per akun &amp; usaha di perangkat ini
            (maks. 5 MB/file). Sinkronisasi brankas dokumen ke server memerlukan endpoint penyimpanan backend pada rilis berikutnya.
          </span>
        </div>

        {uploadOpen && (
          <form onSubmit={handleUpload} className="p-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium">
                Nama Dokumen
                <input
                  type="text"
                  required
                  placeholder="Contoh: Sertifikat NIB OSS 2026"
                  value={docName}
                  onChange={(e) => setDocName(e.target.value)}
                />
              </label>
              <label className="text-xs font-medium">
                Kategori Dokumen
                <select value={docCat} onChange={(e) => setDocCat(e.target.value as BusinessDocCategory)}>
                  {(Object.keys(BUSINESS_DOC_CATEGORY_LABELS) as BusinessDocCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {BUSINESS_DOC_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium">
                Nomor Dokumen (opsional)
                <input
                  type="text"
                  placeholder="Contoh: 1234567890123"
                  value={docNumber}
                  onChange={(e) => setDocNumber(e.target.value)}
                />
              </label>
              <label className="text-xs font-medium">
                Tanggal Kedaluwarsa (opsional)
                <input
                  type="date"
                  value={docExpires}
                  onChange={(e) => setDocExpires(e.target.value)}
                />
              </label>
            </div>

            <label className="text-xs font-medium">
              Catatan (opsional)
              <input
                type="text"
                maxLength={200}
                placeholder="Instansi penerbit atau pengingat perpanjangan..."
                value={docNotes}
                onChange={(e) => setDocNotes(e.target.value)}
              />
            </label>

            <div>
              <span className="text-xs font-medium block mb-1.5">File Dokumen (PDF, Gambar, atau Dokumen — maks. 5 MB)</span>
              <label className="flex flex-col items-center justify-center gap-1.5 p-5 rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface)] hover:border-[var(--primary)] cursor-pointer transition-colors text-center">
                <Upload size={18} className="text-[var(--primary)]" aria-hidden />
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {docFile ? `${docFile.name} (${formatFileSize(docFile.size)})` : "Klik untuk memilih file dari perangkat"}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">PDF, PNG, JPG, WebP, DOC/DOCX</span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
                  className="sr-only"
                  onChange={(e) => {
                    const selected = e.target.files?.[0] ?? null;
                    setDocFile(selected);
                    if (selected && !docName.trim()) {
                      setDocName(selected.name.replace(/\.[^.]+$/, ""));
                    }
                    setUploadErr("");
                  }}
                />
              </label>
            </div>

            {uploadErr && <p role="alert" className="auth-alert error text-xs m-0">{uploadErr}</p>}

            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary text-xs" onClick={() => setUploadOpen(false)}>
                Batal
              </button>
              <button type="submit" className="btn-primary text-xs" disabled={!docFile || uploading}>
                {uploading ? "Menyimpan…" : "Simpan Dokumen"}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value as "all" | BusinessDocCategory)}
          aria-label="Filter kategori dokumen"
          className="text-xs !w-auto"
        >
          <option value="all">Semua Kategori ({docs.length})</option>
          {(Object.keys(BUSINESS_DOC_CATEGORY_LABELS) as BusinessDocCategory[]).map((key) => (
            <option key={key} value={key}>
              {BUSINESS_DOC_CATEGORY_LABELS[key]}
            </option>
          ))}
        </select>

        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
          <input
            type="search"
            className="w-full !pl-8 text-xs"
            placeholder="Cari nama atau nomor dokumen..."
            aria-label="Cari dokumen usaha"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="ms-sheet overflow-x-auto">
        {loading ? (
          <div className="p-6 grid gap-2" aria-busy="true">
            <div className="skeleton h-10 w-full" />
            <div className="skeleton h-10 w-full" />
          </div>
        ) : !filtered.length ? (
          <div className="p-8 text-center grid gap-1.5 justify-items-center">
            <FileText size={22} className="text-[var(--text-muted)]" aria-hidden />
            <p className="text-sm font-semibold m-0">Belum ada dokumen tersimpan pada filter ini.</p>
            <p className="text-xs text-[var(--text-muted)] m-0">
              Klik &ldquo;Unggah Dokumen&rdquo; untuk menyimpan salinan NIB, NPWP, sertifikasi, atau kontrak usaha.
            </p>
          </div>
        ) : (
          <table className="ms-ledger">
            <thead>
              <tr>
                <th>Dokumen</th>
                <th className="w-44">Kategori</th>
                <th className="w-40">Masa Berlaku</th>
                <th className="num w-24">Ukuran</th>
                <th className="num w-40">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((doc) => {
                const expiry = getExpiryMeta(doc.expiresAt);
                return (
                  <tr key={doc.id}>
                    <td>
                      <div className="font-semibold text-[var(--text-primary)]">{doc.name}</div>
                      {doc.docNumber && (
                        <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          No: {doc.docNumber}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="status-pill neutral">{BUSINESS_DOC_CATEGORY_LABELS[doc.category]}</span>
                    </td>
                    <td>
                      <span className={`status-pill ${expiry.tone}`}>{expiry.label}</span>
                    </td>
                    <td className="num tabular-nums text-xs text-[var(--text-muted)]">
                      {formatFileSize(doc.sizeBytes)}
                    </td>
                    <td className="num">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="ms-row-action-link inline-flex items-center gap-1"
                          onClick={() => setPreviewDoc(doc)}
                        >
                          <Eye size={13} aria-hidden /> Lihat
                        </button>
                        <a
                          href={doc.dataUrl}
                          download={doc.name}
                          className="ms-row-more-btn inline-flex items-center justify-center"
                          aria-label={`Unduh ${doc.name}`}
                          title="Unduh"
                        >
                          <Download size={14} aria-hidden />
                        </a>
                        <button
                          type="button"
                          className="ms-row-more-btn text-[var(--danger-text)]"
                          aria-label={`Hapus ${doc.name}`}
                          title="Hapus"
                          onClick={() => void handleDelete(doc)}
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau ${previewDoc.name}`}
            className="modal-card max-w-2xl w-full max-h-[90vh] flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="m-0 text-base font-bold">{previewDoc.name}</h3>
                <p className="m-0 text-xs text-[var(--text-muted)]">
                  {BUSINESS_DOC_CATEGORY_LABELS[previewDoc.category]} · {formatFileSize(previewDoc.sizeBytes)}
                  {previewDoc.docNumber ? ` · No. ${previewDoc.docNumber}` : ""}
                </p>
              </div>
              <button type="button" className="ms-row-more-btn" aria-label="Tutup pratinjau" onClick={() => setPreviewDoc(null)}>
                <X size={16} aria-hidden />
              </button>
            </div>

            {previewDoc.notes && (
              <p className="m-0 text-xs text-[var(--text-secondary)] p-2.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)]">
                {previewDoc.notes}
              </p>
            )}

            <div className="flex-1 min-h-[260px] max-h-[60vh] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] flex items-center justify-center p-2">
              {previewDoc.mimeType.startsWith("image/") ? (
                <img src={previewDoc.dataUrl} alt={previewDoc.name} className="max-w-full max-h-[55vh] object-contain rounded-lg" />
              ) : previewDoc.mimeType === "application/pdf" ? (
                <iframe src={previewDoc.dataUrl} title={previewDoc.name} className="w-full h-[55vh] rounded-lg border-0 bg-white" />
              ) : (
                <div className="p-6 text-center grid gap-2 justify-items-center">
                  <FileText size={28} className="text-[var(--primary)]" aria-hidden />
                  <p className="m-0 text-xs text-[var(--text-secondary)]">
                    Pratinjau langsung tidak didukung untuk format <code>{previewDoc.mimeType}</code>.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <a href={previewDoc.dataUrl} download={previewDoc.name} className="btn-primary text-xs no-underline">
                <Download size={14} aria-hidden /> Unduh Dokumen
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
