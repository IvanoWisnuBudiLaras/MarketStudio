"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import type { Offering, WorkspaceProfile } from "../client";
import { HelpTip } from "../glossary";
import {
  downloadImportTemplateCsv,
  downloadImportTemplateXlsx,
  exportCatalogCsv,
  exportCatalogXlsx,
} from "../lib/catalog-io";

export function CatalogHeaderBand({
  profile,
  activeCount,
  archivedCount,
  filteredCount,
  statusFilter,
  onStatusChange,
  canRead,
  canWrite,
  sourceList,
  onOpenImport,
  onOpenAdd,
}: {
  profile: WorkspaceProfile | null;
  activeCount: number;
  archivedCount: number;
  filteredCount: number;
  statusFilter: "active" | "archived";
  onStatusChange: (next: "active" | "archived") => void;
  canRead: boolean;
  canWrite: boolean;
  sourceList: Offering[];
  onOpenImport: () => void;
  onOpenAdd: () => void;
}) {
  const [exportOpen, setExportOpen] = useState(false);
  const exportWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [exportOpen]);

  return (
    <header className="ms-header-band">
      <div className="ms-header-inner">
        <div className="ms-title-row">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="m-0">Produk &amp; Jasa</h1>
              {profile?.has_production && (
                <span className="status-pill info">Mode Produksi / Racikan Aktif</span>
              )}
              {profile && !profile.has_inventory && (
                <span className="status-pill neutral">Mode Tanpa Stok</span>
              )}
            </div>
            <p className="text-sm text-[var(--text-muted)] m-0 mt-1 flex flex-wrap items-center gap-1.5">
              <span>
                Kelola katalog barang, jasa, harga jual, foto produk, dan biaya satuan (costing WA).
              </span>
              <HelpTip term="Costing" />
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canRead && (
              <div ref={exportWrapRef} className="relative">
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  aria-expanded={exportOpen}
                  aria-haspopup="menu"
                  onClick={() => setExportOpen((v) => !v)}
                >
                  <Download size={14} aria-hidden /> Ekspor
                </button>
                {exportOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-52 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-lg py-1 z-30"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                      onClick={() => {
                        setExportOpen(false);
                        void exportCatalogXlsx(sourceList);
                      }}
                    >
                      Ekspor Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                      onClick={() => {
                        setExportOpen(false);
                        exportCatalogCsv(sourceList);
                      }}
                    >
                      Ekspor CSV (.csv)
                    </button>
                    <div className="my-1 border-t border-[var(--border)]" />
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-muted)]"
                      onClick={() => {
                        setExportOpen(false);
                        void downloadImportTemplateXlsx();
                      }}
                    >
                      Unduh Template (.xlsx)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-muted)]"
                      onClick={() => {
                        setExportOpen(false);
                        downloadImportTemplateCsv();
                      }}
                    >
                      Unduh Template (.csv)
                    </button>
                  </div>
                )}
              </div>
            )}

            {canWrite && (
              <button type="button" className="btn-secondary text-xs" onClick={onOpenImport}>
                <Upload size={14} aria-hidden /> Impor
              </button>
            )}

            {canWrite && (
              <Button
                variant="primary"
                size="md"
                icon={<Plus size={16} aria-hidden />}
                label="Tambah Produk / Jasa"
                onClick={onOpenAdd}
              />
            )}
          </div>
        </div>

        <div className="ms-tabs-row">
          <div className="ms-tabs" role="tablist" aria-label="Status produk">
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === "active"}
              className={`ms-tab${statusFilter === "active" ? " active" : ""}`}
              onClick={() => onStatusChange("active")}
            >
              <span>Aktif</span>
              <span className="ms-tab-count">{activeCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === "archived"}
              className={`ms-tab${statusFilter === "archived" ? " active" : ""}`}
              onClick={() => onStatusChange("archived")}
            >
              <span>Arsip</span>
              <span className="ms-tab-count">{archivedCount}</span>
            </button>
          </div>
          <span className="text-xs text-[var(--text-muted)] pb-2 tabular-nums">
            {filteredCount} item ditampilkan
          </span>
        </div>
      </div>
    </header>
  );
}
