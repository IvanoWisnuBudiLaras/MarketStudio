"use client";

import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Camera, Tag, Trash2, X } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import type { Offering } from "../client";
import { compressImageFile, readImageFile } from "../lib/local-media-store";
import { CatalogAvatar } from "./CatalogAvatar";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function typeLabel(t: Offering["offering_type"]): string {
  if (t === "goods") return "Barang";
  if (t === "service") return "Jasa";
  return "Kombinasi";
}

export function CatalogInspector({
  offering,
  photo,
  canWrite,
  busy,
  onClose,
  onPhotoChange,
  onPhotoDelete,
  onEditPrice,
  onArchiveToggle,
}: {
  offering: Offering;
  photo?: string;
  canWrite: boolean;
  busy: boolean;
  onClose: () => void;
  onPhotoChange: (offeringId: string, originalDataUrl: string, previewDataUrl: string) => Promise<void>;
  onPhotoDelete: (offeringId: string) => Promise<void>;
  onEditPrice: (o: Offering, trigger: HTMLButtonElement) => void;
  onArchiveToggle: (o: Offering, trigger: HTMLButtonElement) => void;
}) {
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState("");

  useEffect(() => {
    setPhotoErr("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offering.offering_id, onClose]);

  const costText =
    offering.cost_status === "restricted"
      ? "Akses dibatasi"
      : offering.unit_cost_idr != null
        ? `${currency.format(offering.unit_cost_idr)}/${offering.unit}`
        : "Belum dinilai";

  const stockText = offering.requires_stock_movement
    ? offering.qty_on_hand == null
      ? "Akses dibatasi"
      : `${Number(offering.qty_on_hand).toLocaleString("id-ID")} ${offering.unit}`
    : "Non-stok";

  return (
    <>
      <div className="ms-inspector-backdrop" onClick={onClose} aria-hidden />
      <aside className="ms-inspector" aria-label={`Detail ${offering.name}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CatalogAvatar src={photo} name={offering.name} size={48} />
            <div className="min-w-0">
              <h2 className="m-0 text-base font-bold text-[var(--text-primary)] truncate">
                {offering.name}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className="status-pill neutral">{typeLabel(offering.offering_type)}</span>
                <span className={`status-pill ${offering.is_archived ? "warn" : "ok"}`}>
                  {offering.is_archived ? "Diarsipkan" : "Aktif"}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="ms-row-more-btn shrink-0"
            aria-label="Tutup panel detail"
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="btn-secondary !px-3 !py-1.5 text-xs cursor-pointer inline-flex items-center gap-1.5">
              <Camera size={13} aria-hidden />
              <span>{photoBusy ? "Memproses…" : photo ? "Ganti Foto" : "Unggah Foto"}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={photoBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setPhotoBusy(true);
                  setPhotoErr("");
                  try {
                    const original = await readImageFile(file);
                    const preview = await compressImageFile(file, 400);
                    await onPhotoChange(offering.offering_id, original, preview);
                  } catch (err) {
                    setPhotoErr(err instanceof Error ? err.message : "Gagal memproses foto.");
                  } finally {
                    setPhotoBusy(false);
                  }
                }}
              />
            </label>
            {photo && (
              <button
                type="button"
                className="btn-secondary !px-2.5 !py-1.5 text-xs text-[var(--danger-text)]"
                disabled={photoBusy}
                onClick={() => void onPhotoDelete(offering.offering_id)}
              >
                <Trash2 size={13} aria-hidden /> Hapus Foto
              </button>
            )}
          </div>
        )}
        {photoErr && (
          <p role="alert" className="auth-alert error text-xs m-0">
            {photoErr}
          </p>
        )}

        <div className="grid gap-2 text-xs border-t border-[var(--border)] pt-3">
          <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
            <span className="text-[var(--text-muted)]">Harga Jual</span>
            <span className="font-bold tabular-nums text-[var(--text-primary)]">
              {currency.format(offering.unit_price_idr)}/{offering.unit}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
            <span className="text-[var(--text-muted)]">Biaya Satuan (WA)</span>
            <span className="font-semibold tabular-nums text-[var(--text-primary)]">{costText}</span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
            <span className="text-[var(--text-muted)]">Margin Kotor</span>
            <span className="font-semibold tabular-nums text-[var(--text-primary)]">
              {offering.margin_pct !== null && offering.margin_pct !== undefined
                ? `${offering.margin_pct}%`
                : "Belum dinilai"}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[var(--text-muted)]">Stok Tersedia</span>
            <span className="font-semibold tabular-nums text-[var(--text-primary)]">{stockText}</span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)]">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">Deskripsi</div>
          <p className="m-0 text-xs text-[var(--text-primary)] leading-relaxed">
            {offering.description?.trim() || "Belum ada deskripsi untuk produk ini."}
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!offering.is_archived && (
              <Button
                variant="primary"
                size="sm"
                icon={<Tag size={13} aria-hidden />}
                label="Ubah Harga"
                onClick={(e) => onEditPrice(offering, e.currentTarget)}
              />
            )}
            <button
              type="button"
              className="btn-secondary !px-3 text-xs"
              disabled={busy}
              onClick={(e) => onArchiveToggle(offering, e.currentTarget)}
            >
              {offering.is_archived ? (
                <>
                  <ArchiveRestore size={13} aria-hidden /> Pulihkan
                </>
              ) : (
                <>
                  <Archive size={13} aria-hidden /> Arsipkan
                </>
              )}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
