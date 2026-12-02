"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Plus, Search, Trash2, X } from "lucide-react";
import {
  api,
  ApiError,
  formatQty,
  formatShortDateTime,
  formatUnifiedError,
  idr,
  type Offering,
  type PricingDecision,
  type WorkspaceProfile,
} from "../client";
import { GLOSSARY_TERMS, HelpTerm, type GlossaryTermKey } from "./help-glossary";

export function ModalShell({
  open,
  title,
  subtitle,
  onClose,
  size = "md",
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: "sm" | "md" | "lg";
  children: ReactNode;
}) {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      const firstInput = dialogRef.current?.querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
      );
      firstInput?.focus();
    }, 10);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      previousFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="ms-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className={`ms-modal ms-modal-${size}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ms-modal-header">
          <div>
            <h2 className="ms-modal-title">{title}</h2>
            {subtitle && <p className="ms-modal-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="icon-close-btn" aria-label={`Tutup ${title}`} onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="ms-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function OfferingModal({
  open,
  onClose,
  onSubmit,
  defaultType = "goods",
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (body: object) => Promise<void>;
  defaultType?: "goods" | "service" | "hybrid";
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [offeringType, setOfferingType] = useState<"goods" | "service" | "hybrid">(defaultType);
  const [unit, setUnit] = useState(defaultType === "service" ? "sesi" : "pcs");
  const [price, setPrice] = useState("");
  const [serviceCost, setServiceCost] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (open) {
      setError("");
      setOfferingType(defaultType);
      setUnit(defaultType === "service" ? "sesi" : "pcs");
    }
  }, [open, defaultType]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    const priceNum = Number(price);
    if (!name.trim() || name.trim().length < 2) {
      setError("Nama produk atau jasa minimal 2 karakter.");
      return;
    }
    if (!unit.trim()) {
      setError("Satuan wajib diisi.");
      return;
    }
    if (!Number.isInteger(priceNum) || priceNum < 0) {
      setError("Harga jual satuan harus bilangan bulat >= 0.");
      return;
    }

    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        offering_type: offeringType,
        unit: unit.trim(),
        unit_price_idr: priceNum,
        description: description.trim(),
      };
      if (offeringType !== "goods" && serviceCost.trim() !== "") {
        payload.service_cost_idr = Number(serviceCost);
      }
      await onSubmit(payload);
      setName("");
      setPrice("");
      setServiceCost("");
      setDescription("");
      onClose();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Tambah Produk / Jasa"
      subtitle="Tambahkan barang dagangan, jasa murni, atau produk kombinasi ke katalog usaha."
    >
      <form onSubmit={handleSubmit} noValidate className="grid gap-4">
        {error && (
          <div className="ms-alert ms-alert-error" role="alert">
            {error}
          </div>
        )}
        <label className="ms-field">
          <span>Nama produk / jasa</span>
          <input
            type="text"
            required
            placeholder="Contoh: Bakso Urat atau Jasa Servis AC"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="ms-field">
            <span>Tipe offering</span>
            <select
              value={offeringType}
              onChange={(e) => {
                const next = e.target.value as "goods" | "service" | "hybrid";
                setOfferingType(next);
                if (next === "service" && unit === "pcs") setUnit("sesi");
                if (next !== "service" && unit === "sesi") setUnit("pcs");
              }}
            >
              <option value="goods">Barang (lacak stok &amp; WA)</option>
              <option value="service">Jasa murni (tanpa stok)</option>
              <option value="hybrid">Kombinasi barang &amp; jasa</option>
            </select>
          </label>

          <label className="ms-field">
            <span>Satuan</span>
            <input
              type="text"
              required
              placeholder="pcs, porsi, kg, sesi, jam"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="ms-field">
            <span>Harga jual per satuan (Rp)</span>
            <input
              type="number"
              required
              min={0}
              step={1}
              placeholder="15000"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>

          {offeringType !== "goods" && (
            <div className="ms-field">
              <div className="inline-flex items-center gap-1">
                <label htmlFor="off-service-cost">Biaya dasar jasa (Rp, opsional)</label>
                <HelpTerm term="Costing" compact />
              </div>
              <input
                id="off-service-cost"
                type="number"
                min={0}
                step={1}
                placeholder="Kosongkan jika belum dinilai"
                value={serviceCost}
                onChange={(e) => setServiceCost(e.target.value)}
              />
            </div>
          )}
        </div>

        <label className="ms-field">
          <span>Catatan / deskripsi singkat (opsional)</span>
          <input
            type="text"
            maxLength={240}
            placeholder="Keterangan singkat produk atau cakupan layanan"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan Produk / Jasa"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function PurchaseModal({
  open,
  onClose,
  offerings,
  profile,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  offerings: Offering[];
  profile?: WorkspaceProfile;
  onSubmit: (body: object) => Promise<void>;
}) {
  const lock = useRef(false);
  const stockOfferings = offerings.filter((o) => o.requires_stock_movement && !o.is_archived);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offeringId, setOfferingId] = useState("");
  const [qty, setQty] = useState("");
  const [totalCost, setTotalCost] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [batchCode, setBatchCode] = useState("");

  useEffect(() => {
    if (open) {
      setError("");
      if (!offeringId && stockOfferings[0]) setOfferingId(stockOfferings[0].offering_id);
    }
  }, [open, stockOfferings, offeringId]);

  const selected = stockOfferings.find((o) => o.offering_id === offeringId) ?? stockOfferings[0];
  const qtyNum = Number(qty);
  const costNum = Number(totalCost);
  const previewUnitCost =
    qtyNum > 0 && costNum >= 0 && Number.isFinite(qtyNum) && Number.isFinite(costNum)
      ? Math.round(costNum / qtyNum)
      : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !selected) return;
    if (!(qtyNum > 0)) {
      setError("Jumlah pembelian harus lebih besar dari 0.");
      return;
    }
    if (!Number.isInteger(costNum) || costNum < 0) {
      setError("Total biaya pembelian harus bilangan bulat >= 0.");
      return;
    }

    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        offering_id: selected.offering_id,
        qty: qty.trim(),
        total_cost_idr: costNum,
        payment_method: "cash",
      };
      if (expiryDate) payload.expiry_date = expiryDate;
      if (batchCode.trim()) payload.batch_code = batchCode.trim();
      await onSubmit(payload);
      setQty("");
      setTotalCost("");
      setExpiryDate("");
      setBatchCode("");
      onClose();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Catat Pembelian Tunai"
      subtitle="Menambah saldo persediaan dan mencatat kas keluar tanpa langsung menjadi HPP sebelum terjual."
    >
      {stockOfferings.length === 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-[var(--muted)]">
            Belum ada produk barang/kombinasi yang melacak stok. Tambahkan produk barang terlebih dahulu.
          </p>
          <div className="flex justify-end">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Tutup
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          {error && (
            <div className="ms-alert ms-alert-error" role="alert">
              {error}
            </div>
          )}
          <label className="ms-field">
            <span>Pilih produk / bahan</span>
            <select
              value={selected?.offering_id ?? ""}
              onChange={(e) => setOfferingId(e.target.value)}
            >
              {stockOfferings.map((o) => (
                <option key={o.offering_id} value={o.offering_id}>
                  {o.name} ({o.unit}) — Stok: {formatQty(o.qty_on_hand)}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="ms-field">
              <span>Jumlah ({selected?.unit ?? "unit"})</span>
              <input
                type="number"
                required
                min="0.001"
                step="any"
                placeholder="10"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <label className="ms-field">
              <span>Total biaya pembelian (Rp)</span>
              <input
                type="number"
                required
                min={0}
                step={1}
                placeholder="120000"
                value={totalCost}
                onChange={(e) => setTotalCost(e.target.value)}
              />
            </label>
          </div>

          {previewUnitCost !== null && (
            <div className="preview-summary-box tabular-nums">
              <span>Estimasi biaya satuan batch ini:</span>
              <strong>
                {idr(previewUnitCost)} / {selected?.unit}
              </strong>
            </div>
          )}

          {(profile?.tracks_expiry ?? true) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="ms-field">
                <div className="inline-flex items-center gap-1">
                  <label htmlFor="pur-expiry-date">Tanggal kedaluwarsa (FEFO, opsional)</label>
                  <HelpTerm term="FEFO" compact />
                </div>
                <input
                  id="pur-expiry-date"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>
              <label className="ms-field">
                <span>Kode batch / nota (opsional)</span>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="Contoh: B-0112"
                  value={batchCode}
                  onChange={(e) => setBatchCode(e.target.value)}
                />
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Batal
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Menyimpan…" : "Catat Pembelian"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

export function SaleModal({
  open,
  onClose,
  offerings,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  offerings: Offering[];
  onSubmit: (body: object) => Promise<void>;
}) {
  const lock = useRef(false);
  const activeOfferings = offerings.filter((o) => !o.is_archived);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lines, setLines] = useState<{ offering_id: string; qty: string; total_price_idr: string }[]>([]);

  useEffect(() => {
    if (open) {
      setError("");
      if (activeOfferings[0]) {
        const first = activeOfferings[0];
        setLines([{ offering_id: first.offering_id, qty: "1", total_price_idr: String(first.unit_price_idr) }]);
      } else {
        setLines([]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function updateLine(idx: number, patch: Partial<{ offering_id: string; qty: string; total_price_idr: string }>) {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        const merged = { ...line, ...patch };
        if (patch.offering_id !== undefined || patch.qty !== undefined) {
          const off = activeOfferings.find((o) => o.offering_id === merged.offering_id);
          const q = Number(merged.qty);
          if (off && Number.isFinite(q) && q > 0) {
            merged.total_price_idr = String(Math.round(q * off.unit_price_idr));
          }
        }
        return merged;
      }),
    );
  }

  const grandTotal = lines.reduce((sum, l) => sum + (Number(l.total_price_idr) || 0), 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !lines.length) return;
    for (const l of lines) {
      if (!(Number(l.qty) > 0)) {
        setError("Jumlah setiap baris penjualan harus > 0.");
        return;
      }
      const tp = Number(l.total_price_idr);
      if (!Number.isInteger(tp) || tp < 0) {
        setError("Nominal total per baris harus bilangan bulat >= 0.");
        return;
      }
    }

    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await onSubmit({
        lines: lines.map((l) => ({
          offering_id: l.offering_id,
          qty: l.qty.trim(),
          total_price_idr: Number(l.total_price_idr),
        })),
        payment_method: "cash",
      });
      onClose();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Catat Penjualan Tunai"
      subtitle="Otomatis menghitung HPP (Weighted Average) untuk barang berstok dan mencatat kas masuk."
      size="lg"
    >
      {activeOfferings.length === 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-[var(--muted)]">
            Belum ada produk atau jasa aktif. Tambahkan produk terlebih dahulu sebelum mencatat penjualan.
          </p>
          <div className="flex justify-end">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Tutup
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          {error && (
            <div className="ms-alert ms-alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="grid gap-3">
            {lines.map((line, idx) => {
              const off = activeOfferings.find((o) => o.offering_id === line.offering_id);
              return (
                <div key={idx} className="sale-line-row">
                  <label className="ms-field flex-1">
                    <span>Produk / jasa</span>
                    <select
                      value={line.offering_id}
                      onChange={(e) => updateLine(idx, { offering_id: e.target.value })}
                    >
                      {activeOfferings.map((o) => (
                        <option key={o.offering_id} value={o.offering_id}>
                          {o.name} ({idr(o.unit_price_idr)}/{o.unit})
                          {o.requires_stock_movement ? ` · Stok ${formatQty(o.qty_on_hand)}` : " · Jasa"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ms-field w-28">
                    <span>Jumlah</span>
                    <input
                      type="number"
                      required
                      min="0.001"
                      step="any"
                      value={line.qty}
                      onChange={(e) => updateLine(idx, { qty: e.target.value })}
                    />
                  </label>
                  <label className="ms-field w-40">
                    <span>Total harga (Rp)</span>
                    <input
                      type="number"
                      required
                      min={0}
                      step={1}
                      value={line.total_price_idr}
                      onChange={(e) => updateLine(idx, { total_price_idr: e.target.value })}
                    />
                  </label>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="icon-close-btn self-end mb-1"
                      aria-label="Hapus baris"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  )}
                  {off && !off.requires_stock_movement && (
                    <p className="text-[11px] text-[var(--muted)] w-full">
                      Jasa tidak mengurangi stok fisik; HPP berstatus terbuka bila biaya dasar belum dinilai.
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                const first = activeOfferings[0];
                setLines((prev) => [
                  ...prev,
                  { offering_id: first.offering_id, qty: "1", total_price_idr: String(first.unit_price_idr) },
                ]);
              }}
            >
              <Plus size={14} aria-hidden /> Tambah Baris Item
            </button>

            <div className="preview-summary-box tabular-nums">
              <span>Total Penjualan:</span>
              <strong>{idr(grandTotal)}</strong>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Batal
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Menyimpan…" : "Catat Penjualan"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

export function PricingModal({
  offering,
  workspaceId,
  token,
  onClose,
  onSaved,
}: {
  offering: Offering | null;
  workspaceId: string;
  token: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const lock = useRef(false);
  const [newPrice, setNewPrice] = useState("");
  const [notes, setNotes] = useState("");
  const [decisions, setDecisions] = useState<PricingDecision[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!offering) return;
    setNewPrice(String(offering.unit_price_idr));
    setNotes("");
    setError("");
    api<{ items: PricingDecision[] }>(
      `workspaces/${workspaceId}/offerings/${offering.offering_id}/pricing-decisions`,
      token,
    )
      .then((res) => setDecisions(res.items))
      .catch(() => setDecisions([]));
  }, [offering, workspaceId, token]);

  if (!offering) return null;

  const priceNum = Number(newPrice);
  const projectedMargin =
    offering.unit_cost_idr !== null && Number.isFinite(priceNum) && priceNum > 0
      ? (((priceNum - offering.unit_cost_idr) / priceNum) * 100).toFixed(1)
      : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !offering) return;
    if (!Number.isInteger(priceNum) || priceNum < 0) {
      setError("Harga baru harus bilangan bulat >= 0.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api(
        `workspaces/${workspaceId}/offerings/${offering.offering_id}/pricing`,
        token,
        { new_price_idr: priceNum, strategy_notes: notes.trim() },
        crypto.randomUUID(),
      );
      onSaved();
      onClose();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={Boolean(offering)}
      onClose={onClose}
      title={`Atur Harga — ${offering.name}`}
      subtitle="Perubahan harga hanya berlaku untuk transaksi mendatang; histori penjualan lama tetap utuh."
    >
      <form onSubmit={handleSubmit} noValidate className="grid gap-4">
        {error && (
          <div className="ms-alert ms-alert-error" role="alert">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 preview-summary-box tabular-nums">
          <div>
            <span className="text-xs text-[var(--muted)] block">Harga saat ini</span>
            <strong>{idr(offering.unit_price_idr)}/{offering.unit}</strong>
          </div>
          <div>
            <span className="text-xs text-[var(--muted)] block">Modal / Biaya Satuan</span>
            <strong>{idr(offering.unit_cost_idr)}</strong>
          </div>
        </div>

        <label className="ms-field">
          <span>Harga jual baru (Rp)</span>
          <input
            type="number"
            required
            min={0}
            step={1}
            value={newPrice}
            onChange={(e) => setNewPrice(e.target.value)}
          />
        </label>

        {projectedMargin !== null && (
          <p className="text-xs text-[var(--muted)] tabular-nums">
            Estimasi margin kotor baru: <strong>{projectedMargin}%</strong>
          </p>
        )}

        <label className="ms-field">
          <span>Catatan keputusan harga (opsional)</span>
          <input
            type="text"
            maxLength={500}
            placeholder="Misal: Penyesuaian kenaikan harga bahan baku"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>

        {decisions.length > 0 && (
          <div className="border-t border-[var(--border)] pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-2">
              Riwayat Keputusan Harga
            </h3>
            <ul className="grid gap-1.5 max-h-36 overflow-y-auto text-xs">
              {decisions.map((d) => (
                <li key={d.decision_id} className="flex justify-between gap-2 bg-[var(--canvas)] p-2 rounded-md tabular-nums">
                  <span>
                    {idr(d.previous_price_idr)} &rarr; <strong>{idr(d.new_price_idr)}</strong>
                    {d.strategy_notes ? ` · ${d.strategy_notes}` : ""}
                  </span>
                  <span className="text-[var(--muted)] shrink-0">{formatShortDateTime(d.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan Keputusan Harga"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export type QuickCommandItem = {
  id: string;
  label: string;
  category: string;
  hint?: string;
  onSelect: () => void;
};

export function CommandPaletteModal({
  open,
  onClose,
  items,
  offerings,
  onNavigateGlossary,
}: {
  open: boolean;
  onClose: () => void;
  items: QuickCommandItem[];
  offerings: Offering[];
  onNavigateGlossary: () => void;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const q = query.trim().toLowerCase();
  const matchedCommands = items.filter(
    (it) => !q || it.label.toLowerCase().includes(q) || it.category.toLowerCase().includes(q),
  );
  const matchedOfferings = offerings.filter((o) => !q || o.name.toLowerCase().includes(q)).slice(0, 5);
  const matchedTerms = (Object.keys(GLOSSARY_TERMS) as GlossaryTermKey[]).filter(
    (k) => !q || k.toLowerCase().includes(q) || GLOSSARY_TERMS[k].short.toLowerCase().includes(q),
  ).slice(0, 3);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Pencarian Cepat (Ctrl + K)"
      subtitle="Cari menu studio, produk/jasa, tindakan cepat, atau istilah bisnis."
      size="md"
    >
      <div className="ms-search-input-wrap mb-4">
        <Search size={16} aria-hidden />
        <input
          type="search"
          placeholder="Ketik fitur, produk, atau istilah (mis. Penjualan, HPP, FEFO)…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Kata kunci pencarian cepat"
        />
      </div>

      <div className="grid gap-4 max-h-80 overflow-y-auto">
        {matchedCommands.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-1.5">
              Navigasi &amp; Tindakan
            </h3>
            <div className="grid gap-1">
              {matchedCommands.slice(0, 7).map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  className="cmd-item-btn"
                  onClick={() => {
                    cmd.onSelect();
                    onClose();
                  }}
                >
                  <div>
                    <strong className="text-[13.5px]">{cmd.label}</strong>
                    <span className="text-[11.5px] text-[var(--muted)] ml-2">{cmd.category}</span>
                  </div>
                  <ArrowRight size={14} aria-hidden />
                </button>
              ))}
            </div>
          </div>
        )}

        {matchedOfferings.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-1.5">
              Produk &amp; Jasa
            </h3>
            <div className="grid gap-1">
              {matchedOfferings.map((o) => (
                <div key={o.offering_id} className="cmd-static-row tabular-nums">
                  <span>{o.name}</span>
                  <span className="text-xs text-[var(--muted)]">
                    {idr(o.unit_price_idr)}/{o.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {matchedTerms.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] mb-1.5">
              Glosarium Bisnis
            </h3>
            <div className="grid gap-1">
              {matchedTerms.map((term) => (
                <button
                  key={term}
                  type="button"
                  className="cmd-item-btn"
                  onClick={() => {
                    onClose();
                    onNavigateGlossary();
                  }}
                >
                  <div className="text-left">
                    <strong className="text-[13px]">{GLOSSARY_TERMS[term].title}</strong>
                    <p className="text-[11.5px] text-[var(--muted)] truncate max-w-md">
                      {GLOSSARY_TERMS[term].short}
                    </p>
                  </div>
                  <ArrowRight size={14} aria-hidden />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
