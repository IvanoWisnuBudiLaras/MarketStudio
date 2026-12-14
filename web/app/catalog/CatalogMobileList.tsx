"use client";

import type { Offering } from "../client";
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

export function CatalogMobileList({
  items,
  photos,
  canWrite,
  selectedIds,
  onToggleSelect,
  inspectedId,
  onInspect,
}: {
  items: Offering[];
  photos: Record<string, string>;
  canWrite: boolean;
  selectedIds: string[];
  onToggleSelect: (id: string, checked: boolean) => void;
  inspectedId: string | null;
  onInspect: (o: Offering) => void;
}) {
  return (
    <div className="ms-mobile-list ms-sheet">
      {items.map((o) => {
        const isInspected = inspectedId === o.offering_id;
        const stockText = o.requires_stock_movement
          ? o.qty_on_hand == null
            ? "Akses dibatasi"
            : `Stok ${Number(o.qty_on_hand).toLocaleString("id-ID")} ${o.unit}`
          : "Non-stok";

        return (
          <div
            key={o.offering_id}
            className={`flex items-center gap-2 px-3 py-2.5 border-b border-[var(--border)] last:border-b-0 ${
              isInspected ? "bg-[var(--selected-bg)]" : ""
            }`}
          >
            {canWrite && (
              <label className="flex items-center justify-center w-9 h-10 shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  aria-label={`Pilih ${o.name}`}
                  className="!w-4 !h-4 !min-h-0"
                  checked={selectedIds.includes(o.offering_id)}
                  onChange={(e) => onToggleSelect(o.offering_id, e.target.checked)}
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => onInspect(o)}
              className="flex-1 min-w-0 flex items-center justify-between gap-2.5 text-left !text-[var(--text-primary)] !bg-transparent !border-0 !p-0"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <CatalogAvatar src={photos[o.offering_id]} name={o.name} size={36} />
                <div className="min-w-0">
                  <div className="font-semibold text-[13.5px] text-[var(--text-primary)] truncate">
                    {o.name}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[var(--text-muted)]">
                    <span>{typeLabel(o.offering_type)}</span>
                    {o.margin_pct != null && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">Margin {o.margin_pct}%</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="font-semibold text-[13.5px] text-[var(--text-primary)] tabular-nums">
                  {currency.format(o.unit_price_idr)}
                  <span className="text-[11px] font-normal text-[var(--text-muted)]">/{o.unit}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{stockText}</div>
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}
