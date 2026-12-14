"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, formatUserError, type Offering } from "../client";

type Transaction = { kind: "sales" | "purchases" | "reversal"; body: object; key: string; source?: string };
type Capabilities = Record<string, boolean>;

export function TransactionGrid({ workspaceId, actorId, token, sync }: {
  workspaceId: string;
  actorId: string;
  token: string;
  sync: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<Capabilities>();
  const [products, setProducts] = useState<Offering[]>([]);
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState("");
  const [kind, setKind] = useState<Transaction["kind"]>("sales");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Transaction>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submission = useRef(false);
  const path = `workspaces/${workspaceId}`;
  const cache = `marketstudio:transaction-grid:${actorId}:${workspaceId}`;

  useEffect(() => {
    const read = (raw: string | null) => {
      try {
        const stored = JSON.parse(raw ?? "null") as Transaction | null;
        if (stored && (stored.kind === "sales" || stored.kind === "purchases"
          || (stored.kind === "reversal" && /^(?:sal|pur)_[a-zA-Z0-9_-]+$/.test(stored.source ?? ""))) && typeof stored.key === "string") return stored;
      } catch { /* Keep the in-memory submission when storage is blocked or corrupt. */ }
      return undefined;
    };
    setPending(read(localStorage.getItem(cache)));
    const sync = (event: StorageEvent) => {
      if (event.key === cache) setPending(read(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [cache]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<{ item: Capabilities }>(`${path}/capabilities`, token, undefined, undefined, "GET", { signal })
      .then(async ({ item }) => {
        if (signal.aborted) return;
        setAccess(item);
        if (item["products.read"] && item["transactions.create"]) {
          const response = await api<{ items: Offering[] }>(`${path}/offerings`, token, undefined, undefined, "GET", { signal });
          if (!signal.aborted) setProducts(response.items);
        }
      })
      .catch((failure) => { if (!signal.aborted) setError(formatUserError(failure)); });
    return () => controller.abort();
  }, [open, path, token]);

  function checkpoint(value?: Transaction) {
    setPending(value);
    try {
      if (value) localStorage.setItem(cache, JSON.stringify(value));
      else localStorage.removeItem(cache);
    } catch { /* Keep the idempotency key in memory if browser storage is unavailable. */ }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submission.current) return;
    const form = event.currentTarget;
    const inputs = new FormData(form);
    let request = pending;
    if (!request) {
      if (kind === "reversal") {
        const source = String(inputs.get("source") ?? "").trim();
        const reason = String(inputs.get("reason") ?? "").trim();
        if (!/^(?:sal|pur)_[a-zA-Z0-9_-]+$/.test(source) || !reason) {
          setError("Isi ID transaksi dari rincian pembelian atau penjualan dan alasan koreksi.");
          return;
        }
        request = { kind, key: crypto.randomUUID(), source, body: { reason } };
      } else {
        const offering = String(inputs.get("product") ?? "");
        const qty = String(inputs.get("qty") ?? "").trim();
        const total = String(inputs.get("total") ?? "").trim();
        if (!offering || !qty || !/^\d+$/.test(total) || Number(total) > 10 ** 15) {
          setError("Isi produk, jumlah, dan total rupiah bulat.");
          return;
        }
        const item = { offering_id: offering, qty };
        const expiry = String(inputs.get("expiry") ?? "");
        request = {
          kind, key: crypto.randomUUID(),
          body: kind === "sales"
            ? { payment_method: "cash", lines: [{ ...item, total_price_idr: Number(total) }] }
            : { payment_method: "cash", ...item, total_cost_idr: Number(total), ...(expiry ? { expires_at: expiry } : {}) },
        };
      }
      checkpoint(request);
    }

    submission.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const endpoint = request.kind === "reversal"
        ? `transactions/${request.source?.startsWith("sal_") ? "sale" : "purchase"}/${request.source}/reverse`
        : request.kind;
      await api(`${path}/${endpoint}`, token, request.body, request.key);
      checkpoint();
      form.reset();
      setProductId("");
      setSearch("");
      setNotice(request.kind === "reversal"
        ? "Pembalikan tercatat. Transaksi asli tetap ada di riwayat."
        : `${request.kind === "sales" ? "Penjualan" : "Pembelian"} tercatat di Business Studio.`);
      await Promise.all([sync(), api<{ items: Offering[] }>(`${path}/offerings`, token).then(({ items }) => setProducts(items))]);
    } catch (failure) {
      if (!pending && failure instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(failure.status)) checkpoint();
      setError(formatUserError(failure, "Gagal mencatat transaksi."));
    } finally {
      setBusy(false);
      submission.current = false;
    }
  }

  const eligible = kind === "purchases" ? products.filter((item) => item.requires_stock_movement) : products;
  const needle = search.trim().toLocaleLowerCase("id-ID");
  const selectedProduct = eligible.find((product) => product.offering_id === productId);
  const visible = eligible.filter((product) => product.offering_id === productId ||
    `${product.name} ${product.unit}`.toLocaleLowerCase("id-ID").includes(needle));
  const canWrite = access?.["products.read"] && access?.["transactions.create"];
  return <details className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Catat transaksi tunai</summary>
    {open && !access && <p role="status">Memeriksa akses transaksi…</p>}
    {open && access && !canWrite && <p>Anda memerlukan izin mencatat transaksi.</p>}
    {open && canWrite && <form className="grid gap-2 pt-3" onSubmit={save}>
      {pending ? <p>Penyimpanan belum dikonfirmasi. Periksa ulang transaksi yang sama.</p> : <>
        <label>Jenis transaksi<select value={kind} disabled={busy} onChange={(event) => { setKind(event.target.value as Transaction["kind"]); setProductId(""); setSearch(""); }}>
          <option value="sales">Penjualan</option>
          {access["inventory.write"] && <option value="purchases">Pembelian stok</option>}
          {access["finance.read"] && <option value="reversal">Balik transaksi tercatat</option>}
        </select></label>
        {kind === "reversal" ? <div className="grid gap-2">
          <p className="text-sm">Pembalikan mencatat dampak kas dan stok pada hari ini. Salin ID dari rincian transaksi asal.</p>
          <label>ID transaksi<input name="source" required maxLength={80} placeholder="sal_… atau pur_…" /></label>
          <label>Alasan koreksi<textarea name="reason" required maxLength={500} rows={2} /></label>
        </div> : <>
        <label>Cari produk transaksi<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="overflow-x-auto" role="region" aria-label="Grid transaksi tunai" tabIndex={0}>
          <table className="w-full min-w-[500px] text-left" key={kind}>
            <thead><tr><th scope="col">Produk atau jasa</th><th scope="col">Jumlah</th><th scope="col">Total (Rp)</th>
              {kind === "purchases" && <th scope="col">Kedaluwarsa</th>}</tr></thead>
            <tbody><tr>
              <td><select name="product" aria-label="Produk transaksi" required value={productId} onChange={(event) => setProductId(event.target.value)}>
                <option value="">Pilih produk</option>
                {visible.map((item) => <option key={item.offering_id} value={item.offering_id}>{item.name} ({item.unit})</option>)}
              </select></td>
              <td><input name="qty" aria-label="Jumlah transaksi" inputMode="decimal" required maxLength={30} /></td>
              <td><input name="total" aria-label="Total transaksi (Rp)" inputMode="numeric" required maxLength={16} /></td>
              {kind === "purchases" && <td><input name="expiry" aria-label="Kedaluwarsa opsional" type="date" /></td>}
            </tr></tbody>
          </table>
        </div>
        {selectedProduct && <p className="text-sm" role="status">
          {selectedProduct.name} · Satuan {selectedProduct.unit} · Harga katalog {new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(selectedProduct.unit_price_idr)}
          {!selectedProduct.requires_stock_movement ? " · Jasa tanpa stok" :
            selectedProduct.qty_on_hand == null ? "" : ` · Stok ${selectedProduct.qty_on_hand} ${selectedProduct.unit}`}
        </p>}
        {!visible.length && <p className="text-sm">Produk yang cocok tidak ditemukan.</p>}
        </>}
      </>}
      <button type="submit" className="w-fit" disabled={busy || (!pending && kind !== "reversal" && !eligible.length)}>
        {pending ? "Periksa penyimpanan transaksi" : kind === "reversal" ? "Konfirmasi pembalikan" : "Konfirmasi dan catat transaksi"}
      </button>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
