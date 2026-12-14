"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError, formatUserError } from "../client";
import { enqueueBulkImport, getJob, retryFailedImport, waitForJob, type JobSummary } from "../lib/jobs";

type Draft = { name: string; offering_type: string; unit: string; unit_price_idr: string };
type ImportCheckpoint = { key: string; retryFrom: string; rows: Draft[]; jobId?: string };
type Product = Omit<Draft, "unit_price_idr"> & { offering_id: string; unit_price_idr: number };
const blank = (): Draft => ({ name: "", offering_type: "goods", unit: "pcs", unit_price_idr: "" });
const maxRows = 500;
const rejectedBeforeEnqueue = new Set(["invalid_content_length", "invalid_json", "invalid_import", "idempotency_conflict", "catalog_import_active"]);

export function CatalogGrid({ workspaceId, actorId, token, sync }: {
  actorId: string;
  workspaceId: string;
  token: string;
  sync: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [activeImport, setActiveImport] = useState<JobSummary | null>();
  const [canWrite, setCanWrite] = useState<boolean>();
  const [rows, setRows] = useState<Draft[]>([blank()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selected, setSelected] = useState("");
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const [job, setJob] = useState<JobSummary>();
  const [retryFrom, setRetryFrom] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [outcomes, setOutcomes] = useState<{ name: string; error?: string }[]>([]);
  const active = useRef<AbortController | null>(null);
  const submission = useRef<ImportCheckpoint | undefined>(undefined);
  const [recoverable, setRecoverable] = useState(false);
  const storageKey = `marketstudio:catalog-import:${actorId}:${workspaceId}`;
  const path = `workspaces/${workspaceId}/offerings`;
  const watching = job?.status === "queued" || job?.status === "running";
  const peerJob = activeImport && activeImport.job_id !== submission.current?.jobId ? activeImport : null;
  const locked = pending || recoverable || activeImport === undefined || Boolean(peerJob);
  const processed = Number(/^([0-9]+)\//.exec(job?.progress_message ?? "")?.[1] ?? 0);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as ImportCheckpoint | null;
      if (saved && typeof saved.key === "string" && Array.isArray(saved.rows) && saved.rows.length) {
        submission.current = saved;
        setRows(saved.rows);
        setRetryFrom(saved.retryFrom);
        setRecoverable(true);
      }
    } catch {
      // Browser storage may be unavailable. Keep the active submission in memory.
    }
    return () => active.current?.abort();
  }, [storageKey]);

  useEffect(() => {
    if (!expanded || !canWrite) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setActiveImport(undefined);
    async function poll() {
      if (!document.hidden && !active.current) {
        try {
          const { item } = await api<{ item: JobSummary | null }>(
            `${path}/import-jobs/active`, token, undefined, undefined, "GET", { signal: controller.signal },
          );
          if (!controller.signal.aborted) setActiveImport(item);
        } catch {
          if (!controller.signal.aborted) setActiveImport(undefined);
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2500);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [expanded, canWrite, path, token]);

  function checkpoint(value?: ImportCheckpoint) {
    submission.current = value;
    setRecoverable(Boolean(value));
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The active tab can still safely repeat the same idempotency key.
    }
  }

  async function refresh() {
    const response = await api<{ items: Product[] }>(path, token);
    setProducts(response.items);
  }

  async function submit(resume = false) {
    if (active.current || (!resume && locked)) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    try {
      let request = submission.current;
      if (!request) {
        if (resume) return;
        request = { rows, retryFrom, key: crypto.randomUUID() };
        checkpoint(request);
        setJob(undefined);
      }
      let jobId = request.jobId;
      if (!jobId) {
        const payload = request.rows.map((row) => ({
          ...row,
          unit_price_idr: /^\d+$/.test(row.unit_price_idr.trim()) ? Number(row.unit_price_idr) : null,
        }));
        const started = request.retryFrom
          ? await retryFailedImport(token, workspaceId, request.retryFrom, payload, request.key)
          : await enqueueBulkImport(token, workspaceId, payload, request.key);
        if (controller.signal.aborted) return;
        jobId = started.job_id;
        checkpoint({ ...request, jobId });
        setJob(started);
      }
      const done = await waitForJob(token, workspaceId, jobId, setJob, controller.signal);
      if (done.status !== "succeeded") {
        throw new Error(`${done.error?.message ?? "Pekerjaan impor terhenti."} Periksa pekerjaan ${done.job_id} sebelum mengirim ulang.`);
      }

      const failure = (done.result?.failed ?? []) as { index: number; message: string }[];
      const failedRows = failure.map(({ index }) => request.rows[index]);
      const byRow = new Map(failure.map(({ index, message }) => [index, message]));
      setOutcomes(request.rows.map((row, index) => ({ name: row.name, error: byRow.get(index) })));
      checkpoint();
      setRows(failedRows.length ? failedRows : [blank()]);
      setErrors(failure.map(({ message }) => message));
      setRetryFrom(failure.length ? done.job_id : "");
      setNotice(`${Number(done.result?.created ?? 0)} baris tersimpan, ${failure.length} baris perlu dikoreksi.`);
      await Promise.all([refresh(), sync()]);
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (!submission.current?.jobId && failure instanceof ApiError && rejectedBeforeEnqueue.has(failure.code)) {
          if (failure.code === "catalog_import_active") setActiveImport(undefined);
          checkpoint();
        }
        setError(formatUserError(failure, "Gagal memproses katalog."));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  async function finishInterruptedImport() {
    if (!job || pending) return;
    setPending(true);
    setError("");
    try {
      const latest = await getJob(token, workspaceId, job.job_id);
      setJob(latest);
      if (latest.status !== "failed" && latest.status !== "canceled") {
        setNotice("Status pekerjaan berubah. Periksa kembali impor.");
        return;
      }
      await Promise.all([refresh(), sync()]);
      checkpoint();
      setJob(undefined);
      setRows([blank()]);
      setRetryFrom("");
      setErrors([]);
      setNotice("Katalog dimuat ulang. Baris yang sudah tersimpan dapat dilihat di dropdown.");
    } catch (failure) {
      setError(formatUserError(failure, "Gagal memeriksa pekerjaan impor."));
    } finally {
      setPending(false);
    }
  }

  async function changeProduct(archive: boolean) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await api(`${path}/${selected}/${archive ? "archive" : "pricing"}`, token,
        archive ? { reason } : { new_price_idr: /^\d+$/.test(price.trim()) ? Number(price) : null },
        archive ? undefined : crypto.randomUUID());
      setNotice(archive ? "Produk diarsipkan." : "Harga jual tersimpan.");
      if (archive) {
        setSelected("");
        setPrice("");
        setReason("");
      }
      await Promise.all([refresh(), sync()]);
    } catch (failure) {
      setError(formatUserError(failure, "Gagal menyimpan perubahan katalog."));
    } finally {
      setPending(false);
    }
  }

  function paste(event: React.ClipboardEvent<HTMLTableElement>) {
    const clipboard = event.clipboardData.getData("text/plain").replace(/(?:\r?\n)+$/, "");
    if (!clipboard.includes("\t") && !clipboard.includes("\n")) return;
    event.preventDefault();
    const cells = clipboard.split(/\r?\n/).map((line) => line.split("\t"));
    if (retryFrom || locked || cells.length > maxRows || cells.some((row) => row.length !== 4)) {
      setError("Tempel maksimal 500 baris dengan empat kolom. Koreksi baris gagal langsung di grid.");
      return;
    }
    setError("");
    setRows(cells.map(([name, offering_type, unit, unit_price_idr]) => ({
      name, offering_type: ({ produk: "goods", jasa: "service", gabungan: "hybrid" } as Record<string, string>)[offering_type.trim().toLowerCase()]
        ?? offering_type.trim().toLowerCase(), unit, unit_price_idr,
    })));
  }

  function update(index: number, field: keyof Draft, value: string) {
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  }

  return (
    <details className="lg:max-h-[45dvh] overflow-auto shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
      onToggle={(event) => {
        setExpanded(event.currentTarget.open);
        if (event.currentTarget.open && !open) {
          setOpen(true);
          void api<{ item: Record<string, boolean> }>(`workspaces/${workspaceId}/capabilities`, token)
            .then(({ item }) => {
              setCanWrite(Boolean(item["products.write"] && item["products.read"]));
              if (item["products.write"] && item["products.read"]) return refresh();
            })
            .catch((failure) => {
              setOpen(false);
              setError(formatUserError(failure));
            });
        }
      }}>
      <summary className="cursor-pointer font-medium">Kelola katalog dari Spreadsheet</summary>
      {open && canWrite === undefined && <p role="status">Memeriksa akses katalog…</p>}
      {open && canWrite === false && <p>Anda memerlukan izin melihat dan mengubah katalog.</p>}
      {open && canWrite && <div className="grid gap-3 pt-3">
        {activeImport === undefined && !recoverable && <p role="status">Memeriksa pekerjaan impor katalog…</p>}
        {peerJob && !recoverable && <div role="status">
          <p>Impor katalog sedang berjalan di sesi lain. Grid terkunci sampai pekerjaan selesai.</p>
          <progress aria-label="Progres impor sesi lain" max={100} value={peerJob.progress} />
          {peerJob.progress_message && <span>{peerJob.progress_message}</span>}
        </div>}
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <p className="text-xs">Tempel ke grid dengan urutan nama, jenis, satuan, dan harga jual (Rp). Tempelan multibaris mengganti draf. Geser grid untuk melihat semua kolom.</p>
          <div role="region" aria-label="Grid input katalog" tabIndex={0} className="max-h-64 overflow-auto">
            <table onPaste={paste} className="w-full min-w-[640px] text-left text-sm">
              <thead><tr><th scope="col">Baris</th><th scope="col" className="min-w-36">Nama</th><th scope="col" className="min-w-24">Jenis</th>
                <th scope="col" className="min-w-20">Satuan</th><th scope="col" className="min-w-28">Harga jual (Rp)</th><th scope="col" className="min-w-24">Status</th></tr></thead>
              <tbody>{rows.map((row, index) => (
                <tr key={index}>
                  <th scope="row">{index + 1}</th>
                  <td><input aria-label={`Nama baris ${index + 1}`} value={row.name} disabled={locked}
                    onChange={(event) => update(index, "name", event.target.value)} /></td>
                  <td><select aria-label={`Jenis baris ${index + 1}`} value={row.offering_type} disabled={locked}
                    onChange={(event) => update(index, "offering_type", event.target.value)}>
                    <option value="goods">Produk</option><option value="service">Jasa</option><option value="hybrid">Gabungan</option>
                    {!["goods", "service", "hybrid"].includes(row.offering_type) && <option value={row.offering_type}>Jenis tidak valid</option>}
                  </select></td>
                  <td><input aria-label={`Satuan baris ${index + 1}`} value={row.unit} disabled={locked}
                    onChange={(event) => update(index, "unit", event.target.value)} /></td>
                  <td><input aria-label={`Harga jual baris ${index + 1}`} inputMode="numeric" value={row.unit_price_idr} disabled={locked}
                    onChange={(event) => update(index, "unit_price_idr", event.target.value)} /></td>
                  <td>{locked ? (index < processed ? "Diproses" : "Dikunci") : errors[index] ?? "Draf"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            {!retryFrom && <button type="button" className="btn-secondary" disabled={locked || rows.length >= maxRows}
              onClick={() => setRows([...rows, blank()])}>Tambah baris</button>}
            <button type="submit" disabled={locked}>{retryFrom ? "Ulangi baris gagal" : "Simpan baris katalog"}</button>
            {!pending && recoverable && <button type="button" className="btn-secondary" onClick={() => void submit(true)}>Periksa dan lanjutkan impor</button>}
          </div>
        </form>
        {!pending && (job?.status === "failed" || job?.status === "canceled") && (
          <div className="grid gap-1">
            <p className="text-xs">Sebagian baris mungkin sudah tersimpan. Muat ulang katalog dan mulai dengan draf kosong.</p>
            <button type="button" className="btn-secondary w-fit" onClick={() => void finishInterruptedImport()}>Muat ulang katalog dan akhiri impor</button>
          </div>
        )}
        {(watching || (pending && !job && recoverable)) && <div role="status">
          <progress aria-label="Progres impor katalog" max={100} value={job?.progress} />
          <span>{job?.progress_message || "Menyiapkan pekerjaan impor."}</span>
        </div>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void changeProduct(false); }}>
          <label>Produk atau jasa
            <select value={selected} disabled={locked} onChange={(event) => {
              const product = products.find((item) => item.offering_id === event.target.value);
              setSelected(product?.offering_id ?? "");
              setPrice(product ? String(product.unit_price_idr) : "");
              setReason("");
            }}>
              <option value="">Pilih dari katalog</option>
              {products.map((item) => <option key={item.offering_id} value={item.offering_id}>{item.name} ({item.unit})</option>)}
            </select>
          </label>
          <label>Harga jual (Rp)<input inputMode="numeric" value={price} disabled={locked || !selected}
            onChange={(event) => setPrice(event.target.value)} /></label>
          <button type="submit" disabled={locked || !selected}>Simpan harga</button>
          <label>Alasan arsip<input maxLength={500} value={reason} disabled={locked || !selected}
            onChange={(event) => setReason(event.target.value)} /></label>
          <button type="button" className="btn-secondary" disabled={locked || !selected || !reason.trim()}
            onClick={() => void changeProduct(true)}>Arsipkan</button>
        </form>
        {notice && <p role="status">{notice}</p>}
        {outcomes.length > 0 && <details>
          <summary>Hasil impor per baris</summary>
          <ol className="max-h-48 list-decimal overflow-auto pl-6 text-sm">
            {outcomes.map((row, index) => <li key={index}>{row.name || "Nama kosong"} · {row.error ?? "Tersimpan"}</li>)}
          </ol>
        </details>}
      </div>}
      {error && <p role="alert" className="auth-alert error">{error}</p>}
    </details>
  );
}
