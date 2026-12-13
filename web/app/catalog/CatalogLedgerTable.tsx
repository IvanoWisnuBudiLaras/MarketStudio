"use client";

import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Eye, MoreHorizontal } from "lucide-react";
import type { Offering } from "../client";
import { HelpTip } from "../glossary";
import { CatalogAvatar } from "./CatalogAvatar";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const fmtIdr = (val: number | null | undefined) =>
  val === null || val === undefined ? "Belum dinilai" : currency.format(val);

function typeLabel(t: Offering["offering_type"]): string {
  if (t === "goods") return "Barang";
  if (t === "service") return "Jasa";
  return "Kombinasi";
}

export function CatalogLedgerTable({
  items,
  photos,
  canWrite,
  selectedIds,
  onToggleSelect,
  onToggleSelectPage,
  inspectedId,
  onInspect,
  onEditPrice,
  onArchiveToggle,
  busyId,
}: {
  items: Offering[];
  photos: Record<string, string>;
  canWrite: boolean;
  selectedIds: string[];
  onToggleSelect: (id: string, checked: boolean) => void;
  onToggleSelectPage: (checked: boolean) => void;
  inspectedId: string | null;
  onInspect: (o: Offering) => void;
  onEditPrice: (o: Offering, trigger: HTMLButtonElement) => void;
  onArchiveToggle: (o: Offering, trigger: HTMLButtonElement) => void;
  busyId: string;
}) {
  const [menuId, setMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!menuId) return;
    const onPointer = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-catalog-more-menu]")) return;
      setMenuId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuId(null);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuId]);

  const allOnPageSelected =
    items.length > 0 && items.every((o) => selectedIds.includes(o.offering_id));

  return (
    <div className="ms-desktop-table-wrap ms-sheet">
      <table className="ms-ledger">
        <thead>
          <tr>
            {canWrite && (
              <th className="w-10">
                <input
                  type="checkbox"
                  aria-label="Pilih semua produk di halaman ini"
                  className="!w-4 !h-4 !min-h-0"
                  checked={allOnPageSelected}
                  onChange={(e) => onToggleSelectPage(e.target.checked)}
                />
              </th>
            )}
            <th>Produk &amp; Jasa</th>
            <th className="w-24">Tipe</th>
            <th className="num w-32">Harga Jual</th>
            <th className="num w-32 ms-tablet-hide-cost ms-split-hide-col">
              <span className="inline-flex items-center justify-end gap-1">
                Biaya Satuan <HelpTip term="HPP" />
              </span>
            </th>
            <th className="num w-24 ms-split-hide-col">
              <span className="inline-flex items-center justify-end gap-1">
                Margin <HelpTip term="Margin" />
              </span>
            </th>
            <th className="num w-24">Stok</th>
            <th className="num w-36">Aksi</th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => {
            const isInspected = inspectedId === o.offering_id;
            const costText =
              o.cost_status === "restricted"
                ? "Akses dibatasi"
                : o.unit_cost_idr != null
                  ? fmtIdr(o.unit_cost_idr)
                  : "Belum dinilai";
            const stockText = o.requires_stock_movement
              ? o.qty_on_hand == null
                ? "Akses dibatasi"
                : `${Number(o.qty_on_hand).toLocaleString("id-ID")} ${o.unit}`
              : "Non-stok";

            return (
              <tr
                key={o.offering_id}
                className={isInspected ? "is-inspected cursor-pointer" : "cursor-pointer"}
                onClick={() => onInspect(o)}
              >
                {canWrite && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Pilih ${o.name}`}
                      className="!w-4 !h-4 !min-h-0"
                      checked={selectedIds.includes(o.offering_id)}
                      onChange={(e) => onToggleSelect(o.offering_id, e.target.checked)}
                    />
                  </td>
                )}

                <td>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CatalogAvatar src={photos[o.offering_id]} name={o.name} size={36} />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspect(o);
                        }}
                        className="text-left font-semibold !text-[var(--text-primary)] hover:!text-[var(--primary)] truncate block max-w-full !min-h-0 !p-0 !border-0 !bg-transparent"
                      >
                        {o.name}
                      </button>
                      <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                        Satuan: {o.unit}
                      </div>
                    </div>
                  </div>
                </td>

                <td>
                  <span className="status-pill neutral">{typeLabel(o.offering_type)}</span>
                </td>

                <td className="num tabular-nums font-semibold text-[var(--text-primary)]">
                  <div>{fmtIdr(o.unit_price_idr)}/{o.unit}</div>
                  <div className="ms-tablet-cost-sub">Biaya: {costText}</div>
                </td>

                <td className="num tabular-nums text-[var(--text-secondary)] ms-tablet-hide-cost ms-split-hide-col">
                  {costText}
                </td>

                <td className="num tabular-nums text-[var(--text-secondary)] ms-split-hide-col">
                  {o.margin_pct !== null && o.margin_pct !== undefined ? `${o.margin_pct}%` : "—"}
                </td>

                <td className="num tabular-nums text-[var(--text-secondary)]">
                  {stockText}
                </td>

                <td className="num" onClick={(e) => e.stopPropagation()}>
                  <div className="inline-flex items-center justify-end gap-1 relative" data-catalog-more-menu>
                    {canWrite && !o.is_archived ? (
                      <button
                        type="button"
                        className="ms-row-action-link"
                        onClick={(e) => onEditPrice(o, e.currentTarget)}
                      >
                        Ubah Harga
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ms-row-action-link"
                        onClick={() => onInspect(o)}
                      >
                        Detail
                      </button>
                    )}

                    <button
                      type="button"
                      className="ms-row-more-btn"
                      aria-label={`Opsi lainnya untuk ${o.name}`}
                      aria-expanded={menuId === o.offering_id}
                      onClick={() =>
                        setMenuId((prev) => (prev === o.offering_id ? null : o.offering_id))
                      }
                    >
                      <MoreHorizontal size={16} aria-hidden />
                    </button>

                    {menuId === o.offering_id && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full mt-1 w-44 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-lg py-1 z-30 text-left"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]"
                          onClick={() => {
                            setMenuId(null);
                            onInspect(o);
                          }}
                        >
                          <Eye size={13} aria-hidden />
                          <span>Lihat Detail</span>
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busyId === o.offering_id}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]"
                            onClick={(e) => {
                              setMenuId(null);
                              onArchiveToggle(o, e.currentTarget);
                            }}
                          >
                            {o.is_archived ? (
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
                        )}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
