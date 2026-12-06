"use client";

import { useRef, useState, type FormEvent } from "react";
import { api, formatUserError, type Offering } from "../client";
import type { ArtifactData } from "./artifact-schema";

type FormData = Extract<ArtifactData, { type: "form" }>;
type Result = { read_only: boolean; net_price_idr: number; unit_cost_idr: number | null; gross_delta_idr: number | null; simulation_note: string };
const idr = (value: number | null) => value === null ? "Belum diketahui" : new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

export function SimulationForm({ data, offerings, workspaceId, token }: { data: FormData; offerings: Offering[]; workspaceId: string; token: string }) {
  const [offeringId, setOfferingId] = useState(() => offerings.some((item) => item.offering_id === data.offeringId) ? data.offeringId! : "");
  const [price, setPrice] = useState(data.price === undefined ? "" : String(data.price));
  const [discount, setDiscount] = useState(data.discount === undefined ? "0" : String(data.discount));
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    const nextPrice = Number(price);
    const nextDiscount = Number(discount);
    if (!price.trim() || !Number.isSafeInteger(nextPrice) || nextPrice < 0 || !Number.isFinite(nextDiscount) || nextDiscount < 0 || nextDiscount > 100 || (offeringId && !offerings.some((item) => item.offering_id === offeringId))) {
      setError("Periksa produk, harga, dan diskon sebelum menghitung.");
      return;
    }
    running.current = true;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await api<{ item: Result }>(`workspaces/${encodeURIComponent(workspaceId)}/simulations`, token, {
        ...(offeringId ? { offering_id: offeringId } : {}), simulated_price_idr: nextPrice, discount_percent: nextDiscount,
      });
      const item = response.item;
      if (!item || item.read_only !== true || !Number.isFinite(item.net_price_idr) ||
          !(item.unit_cost_idr === null || Number.isFinite(item.unit_cost_idr)) ||
          !(item.gross_delta_idr === null || Number.isFinite(item.gross_delta_idr))) throw new Error("Respons simulasi tidak valid.");
      setResult(item);
    } catch (failure) {
      setError(formatUserError(failure, "Simulasi gagal dihitung."));
    } finally {
      running.current = false; setBusy(false);
    }
  }

  return <section className="panel grid gap-3">
    <h2>Simulasi harga</h2>
    <p className="m-0 text-xs text-[var(--text-muted)]">Simulasi tidak mengubah katalog, persediaan, atau transaksi. Input dan hasil hanya sementara.</p>
    <form onSubmit={submit} className="grid gap-3">
      <label>Produk referensi (opsional)<select value={offeringId} onChange={(event) => { setOfferingId(event.target.value); setResult(null); }}><option value="">Tanpa produk</option>{offerings.map((item) => <option key={item.offering_id} value={item.offering_id}>{item.name}</option>)}</select></label>
      <label>Harga jual (Rp)<input type="number" min="0" step="1" required value={price} onChange={(event) => { setPrice(event.target.value); setResult(null); }} /></label>
      <label>Diskon (%)<input type="number" min="0" max="100" step="0.1" value={discount} onChange={(event) => { setDiscount(event.target.value); setResult(null); }} /></label>
      <button type="submit" disabled={busy}>{busy ? "Menghitung…" : "Hitung simulasi"}</button>
    </form>
    {error && <p role="alert" className="m-0 text-sm">{error}</p>}
    {result && <div role="status" className="grid gap-1 text-sm"><strong>Hasil simulasi</strong><span>Harga setelah diskon: {idr(result.net_price_idr)}</span><span>Biaya per unit: {idr(result.unit_cost_idr)}</span><span>Selisih kotor per unit: {idr(result.gross_delta_idr)}</span></div>}
  </section>;
}
