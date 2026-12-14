"use client";

import { Search } from "lucide-react";
import { ContextualHint } from "../onboarding/ContextualHint";

export type CatalogTypeFilter = "all" | "goods" | "service" | "hybrid";

const TYPE_OPTIONS: Array<{ key: CatalogTypeFilter; label: string }> = [
  { key: "all", label: "Semua" },
  { key: "goods", label: "Barang" },
  { key: "service", label: "Jasa" },
  { key: "hybrid", label: "Kombinasi" },
];

export function CatalogToolbar({
  actorId,
  typeFilter,
  onTypeChange,
  query,
  onQueryChange,
}: {
  actorId: string;
  typeFilter: CatalogTypeFilter;
  onTypeChange: (next: CatalogTypeFilter) => void;
  query: string;
  onQueryChange: (next: string) => void;
}) {
  return (
    <div className="grid gap-3">
      {actorId && <ContextualHint actorId={actorId} hintId="produk" />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="ms-seg" role="tablist" aria-label="Tipe penawaran">
          {TYPE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              role="tab"
              aria-selected={typeFilter === opt.key}
              className={`ms-seg-btn${typeFilter === opt.key ? " active" : ""}`}
              onClick={() => onTypeChange(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            size={15}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            type="search"
            aria-label="Cari nama produk atau jasa"
            placeholder="Cari produk atau jasa..."
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            className="w-full !pl-9"
          />
        </div>
      </div>
    </div>
  );
}
