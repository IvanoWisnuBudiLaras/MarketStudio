"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { BarChart3, Boxes, BriefcaseBusiness, Image, MessageSquare, PanelLeftClose, PanelLeftOpen, Sheet, X } from "lucide-react";
import { trapTabKey } from "../glossary";

const PreviewSheet = dynamic(() => import("../intelligence/embedded-sheet"), { ssr: false, loading: () => <p role="status">Memuat pratinjau lembar…</p> });

type Studio = "business" | "intelligence" | "spreadsheet" | "creative";
const studios: { id: Studio; label: string; icon: typeof Boxes }[] = [
  { id: "business", label: "Business Studio", icon: BriefcaseBusiness },
  { id: "intelligence", label: "Intelligence Studio", icon: MessageSquare },
  { id: "spreadsheet", label: "Spreadsheet Studio", icon: Sheet },
  { id: "creative", label: "Creative Studio", icon: Image },
];
const businessPages = ["Ringkasan", "Produk & Jasa", "Pembelian", "Penjualan", "Persediaan", "Keuangan", "Simulasi Harga & BEP", "Benchmark Harga"];
const actions: Record<string, string> = {
  "Produk & Jasa": "Tambah produk / jasa", Pembelian: "Catat pembelian", Penjualan: "Catat penjualan",
  "Simulasi Harga & BEP": "Hitung simulasi", "Benchmark Harga": "Bandingkan harga",
  intelligence: "Kirim pesan", spreadsheet: "Buka lembar kerja", creative: "Buat konten",
};
const columns: Record<string, string[]> = {
  "Produk & Jasa": ["Produk / jasa", "Jenis", "Harga", "HPP", "Stok"],
  Pembelian: ["Tanggal", "Produk", "Jumlah", "Total biaya", "Status"],
  Penjualan: ["Tanggal", "Produk / jasa", "Jumlah", "Omzet", "HPP"],
  Persediaan: ["Produk", "Jumlah", "Satuan", "Nilai stok"],
  Keuangan: ["Tanggal", "Arah", "Referensi", "Nominal"],
};

export default function DesignPreview() {
  const [studio, setStudio] = useState<Studio>("business");
  const [businessPage, setBusinessPage] = useState("Ringkasan");
  const [collapsed, setCollapsed] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const current = studio === "business" ? businessPage : studio;
  const title = studio === "business" ? businessPage : studios.find((item) => item.id === studio)?.label;

  useEffect(() => {
    if (!dialog) return;
    dialogRef.current?.querySelector<HTMLElement>("input, textarea, select, button")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setDialog(""); requestAnimationFrame(() => triggerRef.current?.focus()); }
      else trapTabKey(event, dialogRef.current);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [dialog]);

  function chooseStudio(next: Studio) { setStudio(next); setNotice(""); }
  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <a className="skip-link" href="#preview-content">Lewati ke konten</a>
      <aside className="sidebar preview-sidebar" aria-label="Navigasi pratinjau" inert={!!dialog}>
        <div className="sidebar-header">
          <strong className="sidebar-label">MarketStudio</strong>
          <button type="button" className="sidebar-toggle" aria-label={collapsed ? "Perluas sidebar" : "Ringkas sidebar"} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>
        <nav className="sidebar-nav" aria-label="Studio pratinjau">
          {studios.map(({ id, label, icon: Icon }) => (
            <div className="sidebar-group" key={id}>
              <button type="button" aria-label={label} aria-current={studio === id ? "page" : undefined} className={`nav-link ${studio === id ? "active-studio" : ""}`} onClick={() => chooseStudio(id)}>
                <span className="nav-link-inner"><Icon size={18} aria-hidden /><span className="sidebar-label">{label}</span></span>
              </button>
              {id === "business" && studio === id && !collapsed && <div className="sidebar-submenu" role="group" aria-label="Halaman Business">
                {businessPages.map((page) => <button type="button" key={page} className="submenu-link" aria-current={page === businessPage ? "page" : undefined} onClick={() => { setBusinessPage(page); setNotice(""); }}>{page}</button>)}
              </div>}
            </div>
          ))}
        </nav>
      </aside>
      <div className="app-content" inert={!!dialog}>
        <div role="status" className="preview-banner">Pratinjau desain lokal · Tanpa akun, backend, data usaha, atau perubahan tersimpan</div>
        <main id="preview-content" tabIndex={-1} className="studio-main">
          <div className="studio-heading"><h1>{title}</h1><p>Pratinjau tampilan kosong. Operasi memerlukan aplikasi dan backend yang terhubung.</p></div>
          {notice && <div className="state-box" role="status"><span>{notice}</span><button type="button" className="btn-secondary" aria-label="Tutup pemberitahuan" onClick={() => setNotice("")}><X size={14} aria-hidden /></button></div>}
          {studio === "business" && businessPage === "Ringkasan" ? <div className="preview-summary">
            {["Omzet", "HPP", "Laba kotor", "Margin", "Kas masuk", "Kas keluar", "Arus kas bersih", "Persediaan", "Jumlah transaksi"].map((label) => <section className="panel" key={label}><h2>{label}</h2><p>Belum ada data</p></section>)}
            <section className="panel preview-wide"><BarChart3 size={18} aria-hidden /><h2>Aktivitas usaha</h2><p>Transaksi akan tampil setelah tersedia di workspace.</p></section>
          </div> : studio === "spreadsheet" ? <section className="min-w-0">
            <p className="text-xs text-[var(--text-secondary)]">Lembar kosong baca-saja untuk pratinjau; toolbar lengkap tersedia di aplikasi.</p>
            <div className="h-[65vh] min-h-[380px]"><PreviewSheet sheetId="preview" sheetName="Pratinjau" minimal /></div>
          </section> : studio === "intelligence" ? <section className="panel grid gap-3">
            <p>Belum ada percakapan.</p>
            <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); setNotice("Tindakan ini membutuhkan backend dan akun yang terhubung."); }}>
              <label>Pertanyaan<textarea rows={3} /></label><button type="submit">Kirim pesan</button>
            </form>
          </section> : <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3"><h2>{title}</h2>
              {actions[current] && <button type="button" className="btn-secondary" onClick={(event) => { triggerRef.current = event.currentTarget; setNotice(""); setDialog(current); }}>{actions[current]}</button>}
            </div>
            {columns[current] && <><label>Cari<input type="search" placeholder={`Cari ${title?.toLowerCase()}`} /></label>
              <div className="overflow-x-auto"><table className="w-full"><thead><tr>{columns[current].map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead></table></div>
            </>}
            <p>Belum ada data untuk ditampilkan dalam pratinjau.</p>
          </section>}
        </main>
      </div>
      {dialog && <div className="modal-backdrop">
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`${actions[dialog]} — pratinjau`} className="modal-card">
          <h2>{actions[dialog]}</h2>
          <p>Pratinjau formulir: data tidak dikirim atau disimpan.</p>
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); setNotice("Tindakan ini membutuhkan backend dan akun yang terhubung."); setDialog(""); requestAnimationFrame(() => triggerRef.current?.focus()); }}>
            {dialog === "Produk & Jasa" && <><label>Nama produk / jasa<input required /></label><label>Harga jual (Rp)<input type="number" min="0" /></label></>}
            {(dialog === "Pembelian" || dialog === "Penjualan") && <><label>Produk<select defaultValue=""><option value="">Belum ada produk</option></select></label><label>Jumlah<input type="number" min="0" /></label></>}
            {(dialog === "Simulasi Harga & BEP" || dialog === "Benchmark Harga") && <label>Harga (Rp)<input type="number" min="0" /></label>}
            {dialog === "intelligence" && <label>Pertanyaan<textarea rows={3} /></label>}
            {dialog === "creative" && <>
              <label>Produk terkait (opsional)<select><option>Belum ada produk</option></select></label>
              <label>Brief konten<textarea rows={3} /></label>
              <label>Tujuan promosi<input /></label>
              <label>Platform<select><option>Instagram</option><option>TikTok</option><option>Lainnya</option></select></label>
              <label>Gaya visual<select><option>Natural</option><option>Minimalis</option><option>Ceria</option></select></label>
              <label>Rasio gambar<select><option>1:1</option><option>4:5</option><option>9:16</option><option>16:9</option></select></label>
              <label>Tone caption<select><option>Ramah</option><option>Informatif</option><option>Profesional</option></select></label>
            </>}
            <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => { setDialog(""); requestAnimationFrame(() => triggerRef.current?.focus()); }}>Batal</button><button type="submit">Lanjutkan</button></div>
          </form>
        </div>
      </div>}
    </div>
  );
}
