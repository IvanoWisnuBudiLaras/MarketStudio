"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, formatUserError } from "../client";
import { LINKED_SHEET_NAMES_LOWER, MAX_COLUMNS, MAX_ROWS, type WorkbookDocumentResponse } from "../worksheet/workbook-adapter";

import { WORKBOOK_FUNCTIONS, type WorkbookProposal } from "./workbook-proposal";

type Entry = { workbook_id: string; display_name: string };


function coordinate(address: string) {
  const match = /^([A-Z]{1,2})([1-9][0-9]{0,2})$/.exec(address.trim().toUpperCase());
  if (!match) throw new Error("Masukkan alamat sel seperti A1.");
  const column = [...match[1]].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const row = Number(match[2]) - 1;
  if (row >= MAX_ROWS || column >= MAX_COLUMNS) throw new Error("Alamat di luar batas workbook.");
  return { row, column };
}

export function WorkbookActions({ workspaceId, token, proposal, onPrepareAnalysis }: {
  workspaceId: string;
  token: string;
  proposal?: WorkbookProposal;
  onPrepareAnalysis: (summary: string) => void;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  const writing = useRef(false);
  const [preview, setPreview] = useState<{ workbook: WorkbookDocumentResponse["workbook"]; description: string }>();
  useEffect(() => {
    setPreview(undefined);
    if (proposal && panel.current) {
      panel.current.open = true;
      panel.current.querySelector("summary")?.focus();
    }
  }, [proposal]);
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [workbookId, setWorkbookId] = useState("default");
  const [document, setDocument] = useState<WorkbookDocumentResponse>();
  const [sheetId, setSheetId] = useState("");
  const [action, setAction] = useState("formula");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const path = `workspaces/${workspaceId}`;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api<{ item: { workbooks: Entry[] } }>(`${path}/workbooks`, token, undefined, undefined, "GET", { signal: controller.signal })
      .then(({ item }) => { if (!controller.signal.aborted) setEntries(item.workbooks); })
      .catch((failure) => { if (!controller.signal.aborted) setError(formatUserError(failure)); });
    return () => controller.abort();
  }, [open, path, token]);

  const url = `${path}/workbook?workbook_id=${encodeURIComponent(workbookId)}`;

  async function load() {
    setBusy(true);
    setError("");
    setNotice("");
    setDocument(undefined);
    setPreview(undefined);
    try {
      const { item } = await api<{ item: WorkbookDocumentResponse }>(url, token);
      setDocument(item);
      setSheetId(item.workbook.sheetOrder[0] ?? "");
    } catch (failure) {
      setError(formatUserError(failure));
    } finally {
      setBusy(false);
    }
  }

  const sheet = document?.workbook.sheets[sheetId];
  const literals = Object.values(sheet?.cellData ?? {}).flatMap((row) => Object.values(row))
    .flatMap((cell) => typeof cell.v === "number" && !cell.f ? [cell.v] : []);
  const sum = literals.reduce((total, value) => total + value, 0);
  const idNumber = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });

  function prepareAnalysis() {
    if (!literals.length || !Number.isFinite(sum)) return;
    const summary = [
      `Ringkasan angka input pada satu lembar kustom, revisi ${document?.revision}.`,
      `Jumlah sel numerik: ${literals.length}; total: ${sum}; minimum: ${Math.min(...literals)}; maksimum: ${Math.max(...literals)}.`,
      "Hasil rumus, data ledger, dan teks sel tidak disertakan. Ulas ringkasan ini tanpa mengasumsikan satuan atau menyebutnya sebagai laporan resmi.",
    ].join(" ");
    onPrepareAnalysis(summary);
    setNotice("Ringkasan siap ditinjau di asisten.");
  }

  function plan(change: WorkbookProposal, document: WorkbookDocumentResponse) {
    const workbook = structuredClone(document.workbook);
    if (change.action === "sheet") {
      const name = change.heading;
      const lower = name.toLowerCase();
      if (workbook.sheetOrder.length >= 20 || LINKED_SHEET_NAMES_LOWER.has(lower)
          || Object.values(workbook.sheets).some((sheet) => sheet.name.toLowerCase() === lower)) {
        throw new Error("Nama lembar sudah dipakai, dicadangkan, atau batas lembar tercapai.");
      }
      const id = `custom_${crypto.randomUUID().replace(/-/g, "")}`;
      workbook.sheetOrder.push(id);
      workbook.sheets[id] = { id, name, rowCount: 100, columnCount: 26, cellData: {} };
      return { workbook, description: `Tambah lembar “${name}”.` };
    }
    const updated = workbook.sheets[sheetId];
    updated.cellData ??= {};
    if (change.action === "column") {
      const rightmost = Object.values(updated.cellData).reduce((last, row) =>
        Object.keys(row).reduce((right, column) => Math.max(right, Number(column)), last), -1);
      const column = rightmost + 1;
      if (column >= MAX_COLUMNS) throw new Error("Batas kolom tercapai.");
      updated.columnCount = Math.max(updated.columnCount ?? 26, column + 1);
      const heading = change.heading;
      if (!heading) throw new Error("Isi judul kolom.");
      (updated.cellData["0"] ??= {})[String(column)] = { v: heading, t: 1 };
      return { workbook, description: `Tambah kolom “${heading}” pada ${updated.name}.` };
    } else {
      const target = coordinate(change.target);
      const start = coordinate(change.start);
      const end = coordinate(change.end);
      const name = change.function;
      if (!WORKBOOK_FUNCTIONS.some((value) => value === name) || start.row > end.row || start.column > end.column ||
          end.row >= (updated.rowCount ?? 100) || end.column >= (updated.columnCount ?? 26)) {
        throw new Error("Pilih fungsi dan rentang yang valid di lembar ini.");
      }
      if (target.row >= start.row && target.row <= end.row && target.column >= start.column && target.column <= end.column) {
        throw new Error("Letakkan hasil di luar rentang sumber.");
      }
      updated.rowCount = Math.max(updated.rowCount ?? 100, target.row + 1);
      updated.columnCount = Math.max(updated.columnCount ?? 26, target.column + 1);
      const row = (updated.cellData[String(target.row)] ??= {});
      const cell = row[String(target.column)];
      if (cell && (cell.v !== undefined || cell.f)) throw new Error("Pilih sel hasil yang kosong.");
      const startAddress = change.start.trim().toUpperCase();
      const endAddress = change.end.trim().toUpperCase();
      const formula = `=${name}(${startAddress}:${endAddress})`;
      row[String(target.column)] = { ...cell, f: formula };
      return { workbook, description: `${updated.name}!${change.target}: ${formula}` };
    }
  }

  async function applyProposal() {
    if (!preview || !document?.can_edit || busy || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { item } = await api<{ item: { revision: number } }>(
        url, token, { workbook: preview.workbook, revision: document.revision }, undefined, "PUT",
      );
      setDocument({ ...document, workbook: preview.workbook, revision: item.revision });
      setPreview(undefined);
      setNotice(`Perubahan tersimpan pada revisi ${item.revision}.`);
    } catch (failure) {
      setError(formatUserError(failure));
      // A lost response may follow a committed write. Keep the exact snapshot
      // and revision for a user-confirmed replay through the workbook CAS.
      if (failure instanceof ApiError && failure.status < 500) setPreview(undefined);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sheet || !document?.can_edit || busy || writing.current) return;
    writing.current = true;
    const fields = new FormData(event.currentTarget);
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const change: WorkbookProposal = action === "column"
        ? { action: "column", heading: String(fields.get("heading") ?? "").trim() }
        : { action: "formula", function: String(fields.get("function")), target: String(fields.get("target")),
            start: String(fields.get("start")), end: String(fields.get("end")) };
      const { workbook } = plan(change, document);
      const { item } = await api<{ item: { revision: number } }>(url, token, { workbook, revision: document.revision }, undefined, "PUT");
      setDocument({ ...document, workbook, revision: item.revision });
      setPreview(undefined);
      setNotice(`Perubahan tersimpan pada revisi ${item.revision}.`);
    } catch (failure) {
      setError(formatUserError(failure));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <details ref={panel} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Tindakan workbook</summary>
    <div className="mt-3 grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label>Workbook<select value={workbookId} disabled={!entries.length || busy} onChange={(event) => {
          setWorkbookId(event.target.value);
          setDocument(undefined);
          setPreview(undefined);
          setNotice("");
        }}>
          {entries.map((item) => <option key={item.workbook_id} value={item.workbook_id}>{item.display_name}</option>)}
        </select></label>
        <button type="button" className="btn-secondary" disabled={!entries.length || busy} onClick={() => void load()}>Muat workbook</button>
      </div>
      {document && <>
        <label>Lembar kustom<select value={sheetId} disabled={busy} onChange={(event) => { setSheetId(event.target.value); setPreview(undefined); }}>
          {document.workbook.sheetOrder.map((id) => <option key={id} value={id}>{document.workbook.sheets[id].name}</option>)}
        </select></label>
        <p className="text-sm">Angka input pada lembar ini · {literals.length} sel · Jumlah {Number.isFinite(sum) ? idNumber.format(sum) : "di luar batas"}.</p>
        <button type="button" className="btn-secondary w-fit" disabled={busy || !literals.length || !Number.isFinite(sum)}
          onClick={prepareAnalysis}>Siapkan analisis angka di asisten</button>
        {proposal && document.can_edit && sheet && <div className="grid gap-2">
          <button type="button" disabled={busy} className="btn-secondary w-fit" onClick={() => {
            setError("");
            setNotice("");
            setPreview(undefined);
            try { setPreview(plan(proposal, document)); }
            catch (failure) { setError(formatUserError(failure)); }
          }}>Pratinjau usulan AI</button>
          {preview && <>
            <p role="status">{preview.description} Revisi sumber {document.revision}.</p>
            <button type="button" className="w-fit" disabled={busy} onClick={() => void applyProposal()}>Terapkan usulan ini</button>
          </>}
        </div>}
        {document.can_edit && sheet && <form className="grid gap-2" onSubmit={save}>
          <label>Tindakan<select aria-label="Tindakan workbook" value={action} disabled={busy} onChange={(event) => setAction(event.target.value)}>
            <option value="formula">Buat rumus</option><option value="column">Tambah kolom</option>
          </select></label>
          {action === "formula" ? <div className="grid gap-2 sm:grid-cols-2">
            <label>Fungsi<select name="function">{WORKBOOK_FUNCTIONS.map((name) => <option key={name}>{name}</option>)}</select></label>
            <label>Sel hasil<input name="target" required maxLength={5} placeholder="D1" /></label>
            <label>Sel awal<input name="start" required maxLength={5} placeholder="A1" /></label>
            <label>Sel akhir<input name="end" required maxLength={5} placeholder="A10" /></label>
          </div> : <label>Judul kolom<input name="heading" required maxLength={80} /></label>}
          <button type="submit" disabled={busy}>Konfirmasi dan simpan</button>
        </form>}
      </>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
