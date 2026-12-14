"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Bell,
  Building2,
  Database,
  FileText,
  Info,
  Lock,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  User,
} from "lucide-react";
import { api, formatUserError, type Workspace, type WorkspaceProfile } from "../client";
import type { AiPreferences } from "../intelligence-chat-sse";
import { ActionForm } from "../business-submenus";
import { useToast } from "../notifications/notification-store";
import { ContextualHint } from "../onboarding/ContextualHint";
import {
  compressImageFile,
  getWorkspaceBranding,
  saveWorkspaceBranding,
} from "../lib/local-media-store";
import { type ThemeMode, useTheme } from "../theme";
import { BusinessDocumentsSection } from "./BusinessDocumentsSection";

type SettingsSectionId =
  | "akun"
  | "profil-usaha"
  | "dokumen"
  | "bisnis"
  | "keamanan"
  | "preferensi"
  | "notifikasi"
  | "privasi";

const NAV_ITEMS: Array<{ id: SettingsSectionId; label: string; Icon: typeof User }> = [
  { id: "profil-usaha", label: "Profil Usaha", Icon: Building2 },
  { id: "dokumen", label: "Dokumen Usaha", Icon: FileText },
  { id: "bisnis", label: "Pengaturan Bisnis", Icon: SlidersHorizontal },
  { id: "akun", label: "Akun Pribadi", Icon: User },
  { id: "keamanan", label: "Keamanan", Icon: Lock },
  { id: "preferensi", label: "Preferensi & AI", Icon: Sparkles },
  { id: "notifikasi", label: "Notifikasi", Icon: Bell },
  { id: "privasi", label: "Data & Privasi", Icon: Database },
];

export function SettingsHub({
  workspace,
  actorId = "",
  profile,
  token,
  onProfileUpdated,
  aiPreferences,
  onAiPreferencesUpdated,
  onCreateWorkspace,
}: {
  workspace?: Workspace;
  actorId?: string;
  profile: WorkspaceProfile | null;
  token: string;
  onProfileUpdated: (p: WorkspaceProfile) => void;
  aiPreferences?: AiPreferences;
  onAiPreferencesUpdated?: (preferences: AiPreferences) => void;
  onCreateWorkspace: (data: FormData) => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [section, setSection] = useState<SettingsSectionId>(workspace ? "profil-usaha" : "akun");

  // Branding & identity (IndexedDB synced with topbar switcher)
  const [brandLogoUrl, setBrandLogoUrl] = useState("");
  const [brandMotto, setBrandMotto] = useState("");
  const [brandDesc, setBrandDesc] = useState("");
  const [brandMsg, setBrandMsg] = useState("");
  const [brandErr, setBrandErr] = useState("");

  useEffect(() => {
    if (!actorId || !workspace?.workspace_id) return;
    let active = true;
    getWorkspaceBranding(actorId, workspace.workspace_id).then((b) => {
      if (!active) return;
      setBrandLogoUrl(b?.logoDataUrl ?? "");
      setBrandMotto(b?.motto ?? "");
      setBrandDesc(b?.description ?? "");
    });
    return () => {
      active = false;
    };
  }, [actorId, workspace?.workspace_id]);

  // Unified Appearance (single canonical Ocean-Navy/Teal palette + Light/Dark/System)
  const { mode, setMode } = useTheme();

  // Adaptive business capabilities (PUT workspaces/:id/profile)
  const [sector, setSector] = useState(profile?.sector ?? "F&B / Perdagangan");
  const [businessModel, setBusinessModel] = useState<"goods" | "service" | "hybrid">(profile?.business_model ?? "hybrid");
  const [hasProduction, setHasProduction] = useState(profile?.has_production ?? false);
  const [hasInventory, setHasInventory] = useState(profile?.has_inventory ?? true);
  const [hasRawMaterials, setHasRawMaterials] = useState(profile?.has_raw_materials ?? false);
  const [hasExpiry, setHasExpiry] = useState(profile?.has_expiry ?? false);
  const [savingCap, setSavingCap] = useState(false);
  const [capMsg, setCapMsg] = useState("");
  const [capErr, setCapErr] = useState("");
  const capRunning = useRef(false);

  useEffect(() => {
    if (!profile) return;
    setSector(profile.sector);
    setBusinessModel(profile.business_model);
    setHasProduction(profile.has_production);
    setHasInventory(profile.has_inventory);
    setHasRawMaterials(profile.has_raw_materials);
    setHasExpiry(profile.has_expiry);
  }, [profile]);

  // Local Notification preferences
  const notifKey = actorId ? `marketstudio.notif-prefs:${actorId}` : "";
  const [toastPref, setToastPref] = useState(true);
  const [bellStockPref, setBellStockPref] = useState(true);

  useEffect(() => {
    if (!notifKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(notifKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { toast?: boolean; bellStock?: boolean };
        if (typeof parsed.toast === "boolean") setToastPref(parsed.toast);
        if (typeof parsed.bellStock === "boolean") setBellStockPref(parsed.bellStock);
      }
    } catch {
      // keep defaults
    }
  }, [notifKey]);

  function saveNotifPrefs(nextToast: boolean, nextBell: boolean) {
    setToastPref(nextToast);
    setBellStockPref(nextBell);
    if (notifKey && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(notifKey, JSON.stringify({ toast: nextToast, bellStock: nextBell }));
        pushToast("Preferensi notifikasi disimpan.", "success");
      } catch {
        // ignore storage quota errors
      }
    }
  }

  async function saveCapabilities(e: FormEvent) {
    e.preventDefault();
    if (!workspace || capRunning.current) return;
    capRunning.current = true;
    setSavingCap(true);
    setCapMsg("");
    setCapErr("");
    try {
      const res = await api<{ item: WorkspaceProfile }>(
        `workspaces/${workspace.workspace_id}/profile`,
        token,
        {
          sector,
          business_model: businessModel,
          has_production: hasProduction,
          has_inventory: hasInventory,
          has_raw_materials: hasRawMaterials,
          has_expiry: hasExpiry,
        },
        undefined,
        "PUT",
      );
      onProfileUpdated(res.item);
      const okText = "Pengaturan kapabilitas adaptif berhasil disimpan tanpa mengubah histori transaksi.";
      setCapMsg(okText);
      pushToast("Pengaturan bisnis diperbarui.", "success");
    } catch (err) {
      setCapErr(formatUserError(err));
    } finally {
      capRunning.current = false;
      setSavingCap(false);
    }
  }

  return (
    <div className="grid gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner pb-4">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Pengaturan</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Pusat pengelolaan akun, profil dan dokumen usaha, kapabilitas operasional, preferensi tampilan, serta privasi data.
              </p>
            </div>
          </div>
        </div>
      </header>

      {actorId && <ContextualHint actorId={actorId} hintId="pengaturan" />}

      <div className="ms-settings-shell">
        <nav className="ms-settings-nav" aria-label="Kategori pengaturan">
          {NAV_ITEMS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? "page" : undefined}
              className={`ms-settings-nav-btn${section === id ? " active" : ""}`}
              onClick={() => setSection(id)}
            >
              <Icon size={15} className="shrink-0" aria-hidden />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="grid gap-4 min-w-0">
          {section === "profil-usaha" && (
            workspace ? (
              <section className="ms-sheet p-5 grid gap-4">
                <div>
                  <h2 className="m-0 text-base font-bold">Profil Usaha — {workspace.name}</h2>
                  <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                    Identitas visual yang tampil di pengalih usaha pada bilah atas aplikasi.
                  </p>
                </div>

                <form
                  className="grid gap-4 max-w-xl"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!actorId) return;
                    setBrandMsg("");
                    setBrandErr("");
                    try {
                      await saveWorkspaceBranding(actorId, workspace.workspace_id, {
                        logoDataUrl: brandLogoUrl || undefined,
                        motto: brandMotto,
                        description: brandDesc,
                      });
                      setBrandMsg("Logo, motto, dan deskripsi usaha tersimpan dan diperbarui pada bilah atas.");
                      pushToast("Profil usaha berhasil diperbarui.", "success");
                    } catch (err) {
                      setBrandErr(err instanceof Error ? err.message : "Gagal menyimpan profil usaha.");
                    }
                  }}
                >
                  <div className="grid gap-2">
                    <span className="text-xs font-medium">Logo / Foto Usaha</span>
                    <div className="flex flex-wrap items-center gap-3">
                      {brandLogoUrl ? (
                        <img
                          src={brandLogoUrl}
                          alt="Logo usaha"
                          className="w-16 h-16 rounded-xl object-cover border border-[var(--border)] shrink-0 bg-[var(--surface-elevated)]"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-elevated)] flex items-center justify-center text-xs font-bold text-[var(--primary)] shrink-0">
                          {workspace.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      <label className="btn-secondary !px-3.5 !py-2 text-xs cursor-pointer inline-flex items-center gap-1.5">
                        <Upload size={14} aria-hidden />
                        <span>{brandLogoUrl ? "Ganti Logo" : "Unggah Logo"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (!f) return;
                            try {
                              const dataUrl = await compressImageFile(f, 256);
                              setBrandLogoUrl(dataUrl);
                              setBrandErr("");
                            } catch (err) {
                              setBrandErr(err instanceof Error ? err.message : "Gagal memproses logo.");
                            }
                          }}
                        />
                      </label>
                      {brandLogoUrl && (
                        <button type="button" className="btn-secondary text-xs text-[var(--danger-text)]" onClick={() => setBrandLogoUrl("")}>
                          Hapus Logo
                        </button>
                      )}
                    </div>
                  </div>

                  <label className="text-xs font-medium">
                    Motto Usaha (opsional)
                    <input
                      type="text"
                      maxLength={120}
                      placeholder="Contoh: Kualitas terjaga, harga bersahabat"
                      value={brandMotto}
                      onChange={(e) => setBrandMotto(e.target.value)}
                    />
                  </label>

                  <label className="text-xs font-medium">
                    Deskripsi Usaha (opsional)
                    <textarea
                      rows={3}
                      maxLength={500}
                      placeholder="Ceritakan produk unggulan, jam operasional, atau profil singkat usaha..."
                      value={brandDesc}
                      onChange={(e) => setBrandDesc(e.target.value)}
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-3">
                    <button type="submit" className="btn-primary text-xs">
                      Simpan Profil Usaha
                    </button>
                    <button
                      type="button"
                      className="ms-row-action-link"
                      onClick={() => setSection("bisnis")}
                    >
                      Atur Model Bisnis &amp; Sektor &rarr;
                    </button>
                  </div>

                  {brandErr && <p role="alert" className="auth-alert error text-xs m-0">{brandErr}</p>}
                  {brandMsg && <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">{brandMsg}</p>}
                </form>
              </section>
            ) : (
              <div className="ms-sheet p-6">
                <p className="text-sm font-semibold m-0">Belum ada profil usaha aktif.</p>
                <p className="text-xs text-[var(--text-muted)] m-0 mt-1">
                  Buka tab Akun Pribadi untuk membuat ruang kerja usaha pertama Anda.
                </p>
              </div>
            )
          )}

          {section === "dokumen" && (
            <BusinessDocumentsSection
              actorId={actorId}
              workspaceId={workspace?.workspace_id}
              workspaceName={workspace?.name}
            />
          )}

          {section === "bisnis" && (
            workspace ? (
              <section className="ms-sheet p-5 grid gap-4">
                <div>
                  <h2 className="m-0 text-base font-bold">Pengaturan Bisnis — {workspace.name}</h2>
                  <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                    Sesuaikan sektor dan modul operasional. Perubahan hanya menyesuaikan tampilan fitur tanpa mengubah histori transaksi.
                  </p>
                </div>

                <form onSubmit={saveCapabilities} className="grid gap-3 max-w-xl">
                  <label className="text-xs font-medium">
                    Sektor / Kategori Usaha
                    <input type="text" required value={sector} onChange={(e) => setSector(e.target.value)} />
                  </label>
                  <label className="text-xs font-medium">
                    Model Operasional
                    <select value={businessModel} onChange={(e) => setBusinessModel(e.target.value as "goods" | "service" | "hybrid")}>
                      <option value="goods">Perdagangan Barang</option>
                      <option value="service">Jasa Murni</option>
                      <option value="hybrid">Kombinasi Barang &amp; Jasa</option>
                    </select>
                  </label>

                  <div className="capability-grid">
                    <label className="capability-toggle">
                      <input type="checkbox" checked={hasProduction} onChange={(e) => setHasProduction(e.target.checked)} />
                      <span className="text-xs font-semibold">Produksi / Racikan</span>
                    </label>
                    <label className="capability-toggle">
                      <input type="checkbox" checked={hasInventory} onChange={(e) => setHasInventory(e.target.checked)} />
                      <span className="text-xs font-semibold">Pelacakan Persediaan</span>
                    </label>
                    <label className="capability-toggle">
                      <input type="checkbox" checked={hasRawMaterials} onChange={(e) => setHasRawMaterials(e.target.checked)} />
                      <span className="text-xs font-semibold">Kelola Bahan Baku</span>
                    </label>
                    <label className="capability-toggle">
                      <input type="checkbox" checked={hasExpiry} onChange={(e) => setHasExpiry(e.target.checked)} />
                      <span className="text-xs font-semibold">Kedaluwarsa (FEFO)</span>
                    </label>
                  </div>

                  <div>
                    <button type="submit" className="btn-primary text-xs" disabled={savingCap}>
                      <SlidersHorizontal size={14} aria-hidden />
                      <span>{savingCap ? "Menyimpan…" : "Simpan Pengaturan Adaptif"}</span>
                    </button>
                  </div>
                  {capErr && <p role="alert" className="auth-alert error text-xs m-0">{capErr}</p>}
                  {capMsg && <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">{capMsg}</p>}
                </form>
              </section>
            ) : (
              <div className="ms-sheet p-6">
                <p className="text-sm font-semibold m-0">Belum ada usaha terpilih.</p>
              </div>
            )
          )}

          {section === "akun" && (
            <div className="grid gap-4">
              <section className="ms-sheet p-5 grid gap-3">
                <h2 className="m-0 text-base font-bold">Informasi Akun Aktif</h2>
                <div className="grid gap-2 text-xs max-w-md">
                  <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                    <span className="text-[var(--text-muted)]">ID Akun</span>
                    <code>{actorId || "—"}</code>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-[var(--text-muted)]">Usaha Aktif</span>
                    <span className="font-semibold">{workspace?.name || "Belum ada"}</span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs text-[var(--text-muted)] flex items-start gap-2">
                  <Info size={14} className="shrink-0 mt-0.5" aria-hidden />
                  <span>Pembaruan nama akun dan alamat email langsung dari antarmuka masih menunggu API profil akun backend.</span>
                </div>
              </section>

              <section className="ms-sheet p-5 grid gap-3">
                <div>
                  <h2 className="m-0 text-base font-bold">Tambah Ruang Kerja Usaha Baru</h2>
                  <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                    Kelola lebih dari satu unit usaha terpisah dari satu akun pemilik.
                  </p>
                </div>
                <div className="max-w-md">
                  <ActionForm label="Buat ruang kerja" onSubmit={onCreateWorkspace}>
                    <label>
                      Nama usaha
                      <input name="name" required placeholder="Contoh: Toko Cabang Barat" />
                    </label>
                    <label>
                      Jenis usaha
                      <select name="type">
                        <option value="umkm_goods">Perdagangan barang</option>
                        <option value="umkm_service">Jasa</option>
                        <option value="umkm_hybrid">Barang dan jasa</option>
                      </select>
                    </label>
                  </ActionForm>
                </div>
              </section>
            </div>
          )}

          {section === "keamanan" && (
            <section className="ms-sheet p-5 grid gap-4">
              <div>
                <h2 className="m-0 text-base font-bold">Keamanan Akun &amp; Sesi</h2>
                <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                  Proteksi akses akun pemilik usaha dan riwayat sesi aktif.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)] flex items-start gap-2">
                <Lock size={15} className="shrink-0 mt-0.5" aria-hidden />
                <span>
                  Perubahan kata sandi di dalam sesi, manajemen perangkat aktif, dan autentikasi dua faktor (2FA) pengguna belum
                  tersedia pada backend saat ini. Gunakan alur &ldquo;Lupa Kata Sandi&rdquo; pada halaman Login bila diperlukan.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary text-xs" disabled title="Menunggu endpoint backend ganti kata sandi terautentikasi">
                  Ubah Kata Sandi (Menunggu Backend)
                </button>
                <button type="button" className="btn-secondary text-xs" disabled title="Menunggu konfigurasi 2FA pengguna">
                  Aktifkan 2FA (Menunggu Backend)
                </button>
              </div>
            </section>
          )}

          {section === "preferensi" && (
            <div className="grid gap-4">
              <section className="ms-sheet p-5 grid gap-4">
                <div>
                  <h2 className="m-0 text-base font-bold">Mode Tampilan Aplikasi</h2>
                  <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                    MarketStudio memakai identitas visual kanonik Ocean Navy &amp; Teal agar seluruh angka dan spreadsheet nyaman dibaca siang maupun malam.
                  </p>
                </div>

                <div className="ms-seg w-fit" role="group" aria-label="Pilih mode warna">
                  {(
                    [
                      ["light", "Mode Terang", Sun],
                      ["dark", "Mode Gelap", Moon],
                      ["system", "Ikuti Sistem", Monitor],
                    ] as [ThemeMode, string, typeof Sun][]
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={mode === id}
                      className={`ms-seg-btn${mode === id ? " active" : ""}`}
                      onClick={() => {
                        setMode(id);
                        pushToast(`Tampilan diubah ke ${label}.`, "info");
                      }}
                    >
                      <Icon size={14} aria-hidden />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </section>

              {aiPreferences && onAiPreferencesUpdated && (
                <section className="ms-sheet p-5 grid gap-3">
                  <div>
                    <h2 className="m-0 text-base font-bold">Preferensi Asisten AI</h2>
                    <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                      Atur gaya penjelasan dan instruksi tambahan untuk Asisten AI di ruang kerja ini.
                    </p>
                  </div>
                  <div className="max-w-xl">
                    <ActionForm
                      label="Simpan preferensi AI"
                      onSubmit={async (fields) => {
                        const detail = fields.get("detail");
                        if (detail !== "simple" && detail !== "standard" && detail !== "detailed") return;
                        onAiPreferencesUpdated({ detail, instructions: String(fields.get("instructions") ?? "").trim() });
                        pushToast("Preferensi Asisten AI disimpan.", "success");
                      }}
                    >
                      <label>
                        Tingkat detail jawaban
                        <select name="detail" defaultValue={aiPreferences.detail}>
                          <option value="simple">Sederhana &amp; Ringkas</option>
                          <option value="standard">Standar</option>
                          <option value="detailed">Mendetail dengan Penjelasan</option>
                        </select>
                      </label>
                      <label>
                        Instruksi kustom (opsional)
                        <textarea
                          name="instructions"
                          rows={3}
                          maxLength={1000}
                          placeholder="Contoh: Utamakan contoh hitungan margin per porsi dalam Rupiah."
                          defaultValue={aiPreferences.instructions}
                        />
                      </label>
                    </ActionForm>
                  </div>
                </section>
              )}
            </div>
          )}

          {section === "notifikasi" && (
            <section className="ms-sheet p-5 grid gap-4">
              <div>
                <h2 className="m-0 text-base font-bold">Preferensi Notifikasi</h2>
                <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                  Kendalikan notifikasi dalam aplikasi. Toast konfirmasi tidak dimasukkan ke riwayat lonceng agar riwayat tetap bersih.
                </p>
              </div>
              <div className="grid gap-2.5 max-w-xl">
                <label className="capability-toggle">
                  <input
                    type="checkbox"
                    checked={toastPref}
                    onChange={(e) => saveNotifPrefs(e.target.checked, bellStockPref)}
                  />
                  <span className="text-xs">
                    <strong className="block">Konfirmasi singkat (Toast)</strong>
                    Menampilkan pesan konfirmasi sementara saat menyimpan harga, produk, atau profil.
                  </span>
                </label>
                <label className="capability-toggle">
                  <input
                    type="checkbox"
                    checked={bellStockPref}
                    onChange={(e) => saveNotifPrefs(toastPref, e.target.checked)}
                  />
                  <span className="text-xs">
                    <strong className="block">Pengingat stok &amp; kedaluwarsa di Lonceng</strong>
                    Menandai stok menipis dan batch mendekati tanggal kedaluwarsa pada Pusat Notifikasi.
                  </span>
                </label>
              </div>
              <p className="text-xs text-[var(--text-muted)] m-0">
                Pengiriman notifikasi email dan WhatsApp otomatis memerlukan konfigurasi kanal server backend.
              </p>
            </section>
          )}

          {section === "privasi" && (
            <section className="ms-sheet p-5 grid gap-3">
              <div>
                <h2 className="m-0 text-base font-bold">Data &amp; Privasi Usaha</h2>
                <p className="m-0 text-xs text-[var(--text-muted)] mt-0.5">
                  Transparansi penyimpanan data lokal browser dan data pencatatan server.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs grid gap-1.5 text-[var(--text-secondary)]">
                <div><strong>1. Media &amp; Dokumen Lokal:</strong> Logo usaha, foto produk, dan brankas dokumen usaha disimpan terpartisi per akun dan per usaha di IndexedDB browser Anda.</div>
                <div><strong>2. Transaksi &amp; Ledger:</strong> Penjualan, pembelian, pergerakan stok FEFO, dan laporan keuangan disimpan di server secara otoritatif.</div>
                <div><strong>3. Penghapusan Akun Permanen:</strong> Penghapusan akun dan ekspor penuh arsip terenkripsi memerlukan endpoint privasi backend.</div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
