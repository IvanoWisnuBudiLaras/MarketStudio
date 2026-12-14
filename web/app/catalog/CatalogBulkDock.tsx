"use client";

import { Archive, ArchiveRestore, ImagePlus, Tag, X } from "lucide-react";

export function CatalogBulkDock({
  selectedCount,
  isArchivedTab,
  onOpenAction,
  onClear,
}: {
  selectedCount: number;
  isArchivedTab: boolean;
  onOpenAction: (action: "price" | "archive" | "restore" | "photo") => void;
  onClear: () => void;
}) {
  if (selectedCount <= 0) return null;

  return (
    <div
      role="region"
      aria-label="Aksi massal katalog terpilih"
      className="ms-bulk-dock"
    >
      <span className="text-xs font-semibold tabular-nums mr-1">
        {selectedCount} dipilih
      </span>

      {!isArchivedTab && (
        <button
          type="button"
          className="ms-dock-btn primary inline-flex items-center gap-1.5"
          onClick={() => onOpenAction("price")}
        >
          <Tag size={13} aria-hidden />
          <span>Ubah Harga</span>
        </button>
      )}

      <button
        type="button"
        className={`ms-dock-btn ${isArchivedTab ? "" : "danger"} inline-flex items-center gap-1.5`}
        onClick={() => onOpenAction(isArchivedTab ? "restore" : "archive")}
      >
        {isArchivedTab ? (
          <>
            <ArchiveRestore size={13} aria-hidden />
            <span>Pulihkan</span>
          </>
        ) : (
          <>
            <Archive size={13} aria-hidden />
            <span>Arsipkan</span>
          </>
        )}
      </button>

      <button
        type="button"
        className="ms-dock-btn inline-flex items-center gap-1.5"
        onClick={() => onOpenAction("photo")}
      >
        <ImagePlus size={13} aria-hidden />
        <span>Foto Massal</span>
      </button>

      <button
        type="button"
        className="ms-dock-btn inline-flex items-center gap-1"
        aria-label="Batalkan pilihan"
        onClick={onClear}
      >
        <X size={13} aria-hidden />
        <span>Batal</span>
      </button>
    </div>
  );
}
