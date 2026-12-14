"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";
import { api, ApiError, formatUserError } from "./client";
import { BrandLogo } from "./brand-logo";
import { compressImageFile, saveWorkspaceBranding } from "./lib/local-media-store";
import { markOnboardingEligible } from "./onboarding/tour-storage";

interface ChipGroup {
  group: string;
  options: {
    id: string;
    label: string;
    model: "goods" | "service" | "hybrid";
    production?: boolean;
    rawMaterials?: boolean;
    expiry?: boolean;
  }[];
}

const BUSINESS_CHIP_GROUPS: ChipGroup[] = [
  {
    group: "Kuliner & F&B",
    options: [
      { id: "warung-makan", label: "Warung Makan & Kafe", model: "hybrid", production: true, rawMaterials: true, expiry: true },
      { id: "katering", label: "Katering & Snack", model: "hybrid", production: true, rawMaterials: true, expiry: true },
      { id: "kedai-kopi", label: "Kedai Kopi & Minuman", model: "hybrid", production: true, rawMaterials: true, expiry: true },
      { id: "roti-kue", label: "Roti, Kue & Frozen Food", model: "hybrid", production: true, rawMaterials: true, expiry: true },
    ],
  },
  {
    group: "Perdagangan & Ritel",
    options: [
      { id: "sembako", label: "Toko Sembako & Kelontong", model: "goods", expiry: true },
      { id: "busana", label: "Busana, Hijab & Aksesoris", model: "goods" },
      { id: "elektronik", label: "Elektronik & Gadget", model: "goods" },
      { id: "grosir", label: "Grosir & Reseller", model: "goods" },
    ],
  },
  {
    group: "Jasa & Layanan",
    options: [
      { id: "bengkel", label: "Servis & Bengkel", model: "hybrid" },
      { id: "laundry", label: "Laundry & Kebersihan", model: "service" },
      { id: "salon", label: "Salon & Perawatan", model: "service" },
      { id: "agensi", label: "Konsultasi, Kursus & Agensi", model: "service" },
    ],
  },
  {
    group: "Produksi & Kerajinan",
    options: [
      { id: "konveksi", label: "Jahit & Konveksi", model: "hybrid", production: true, rawMaterials: true },
      { id: "kerajinan", label: "Kerajinan & Kriya", model: "goods", production: true, rawMaterials: true },
      { id: "agribisnis", label: "Agribisnis & Pangan", model: "goods", expiry: true },
      { id: "custom", label: "Bidang Usaha Lainnya…", model: "hybrid" },
    ],
  },
];

const ALL_CHIPS = BUSINESS_CHIP_GROUPS.flatMap((g) => g.options.map((o) => ({ ...o, group: g.group })));

const PENDING_REG_KEY = (emailAddr: string) => `marketstudio.pending_reg:${emailAddr.trim().toLowerCase()}`;

export type AuthMode =
  | "login"
  | "legacy-login"
  | "register"
  | "verify-email"
  | "forgot-password"
  | "reset-password"
  | "onboarding";

interface AuthOnboardingProps {
  initialMode?: AuthMode;
  initialActorId?: string;
  initialBusinessName?: string;
  initialError?: string;
  devAuthEnabled?: boolean;
  registrationClosed?: boolean;
  trialRegistration?: boolean;
  onAuthenticated: (session: { token: string; actor_id: string; full_name?: string }) => void;
}

export function AuthOnboardingModal({
  initialMode = "login",
  initialActorId = "",
  initialBusinessName = "",
  initialError = "",
  devAuthEnabled = true,
  registrationClosed = false,
  trialRegistration = false,
  onAuthenticated,
}: AuthOnboardingProps) {
  const running = useRef(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [success, setSuccess] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  const [legacyActor, setLegacyActor] = useState("");
  const [legacyPasscode, setLegacyPasscode] = useState("");

  // Register 3-Step State
  const [fullName, setFullName] = useState("");
  const [regBusinessName, setRegBusinessName] = useState("");
  const [npwp, setNpwp] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [regStep, setRegStep] = useState<1 | 2 | 3>(1);
  const [selectedChipId, setSelectedChipId] = useState<string>("sembako");
  const [customSector, setCustomSector] = useState("");
  const [customModel, setCustomModel] = useState<"goods" | "service" | "hybrid">("hybrid");
  const [regLogoDataUrl, setRegLogoDataUrl] = useState("");
  const [regMotto, setRegMotto] = useState("");
  const [regDescription, setRegDescription] = useState("");
  const [regFieldErrors, setRegFieldErrors] = useState<Record<string, string>>({});

  const [requiresTotp, setRequiresTotp] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [verificationToken, setVerificationToken] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Post-session fallback onboarding state (e.g. account verified without workspace)
  const [currentActorId, setCurrentActorId] = useState(initialActorId);
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [businessCategory, setBusinessCategory] = useState("Perdagangan & Ritel — Toko Sembako");
  const [businessType, setBusinessType] = useState<"goods" | "service" | "hybrid">("hybrid");
  const [hasProduction, setHasProduction] = useState(false);
  const [hasInventory, setHasInventory] = useState(true);
  const [hasRawMaterials, setHasRawMaterials] = useState(false);
  const [hasExpiry, setHasExpiry] = useState(false);

  const allowDevAuth = devAuthEnabled && process.env.NEXT_PUBLIC_MARKETSTUDIO_ENV !== "production";

  function resetFeedback() {
    setError("");
    setSuccess("");
  }

  function persistSession(data: { actor_id: string; full_name?: string }) {
    const safeMeta = JSON.stringify({ actor_id: data.actor_id, full_name: data.full_name });
    sessionStorage.setItem("marketstudio.session", safeMeta);
    localStorage.removeItem("marketstudio.session");
  }

  function resolveSelectedCategory() {
    const chip = ALL_CHIPS.find((c) => c.id === selectedChipId) ?? ALL_CHIPS[0];
    if (chip.id === "custom") {
      return {
        sector: customSector.trim() || "Usaha Umum",
        model: customModel,
        production: false,
        rawMaterials: false,
        expiry: false,
      };
    }
    return {
      sector: `${chip.group} — ${chip.label}`,
      model: chip.model,
      production: Boolean(chip.production),
      rawMaterials: Boolean(chip.rawMaterials),
      expiry: Boolean(chip.expiry),
    };
  }

  async function autoCompleteOnboarding(actorId: string, actorName?: string, fallbackBizName?: string | null) {
    let stashed: {
      businessName?: string;
      sector?: string;
      businessType?: "goods" | "service" | "hybrid";
      hasProduction?: boolean;
      hasRawMaterials?: boolean;
      hasExpiry?: boolean;
      logoDataUrl?: string;
      motto?: string;
      description?: string;
    } | null = null;
    try {
      const raw = email.trim() ? localStorage.getItem(PENDING_REG_KEY(email)) : null;
      if (raw) stashed = JSON.parse(raw);
    } catch {
      stashed = null;
    }

    const cat = resolveSelectedCategory();
    const resolvedType = stashed?.businessType ?? cat.model;
    const resolvedName = (stashed?.businessName || fallbackBizName || businessName || actorName || "Usaha Baru").trim();
    const resolvedSector = stashed?.sector || cat.sector;

    const res = await api<{ item: { workspace_id: string } }>("auth/onboarding", "", {
      business_name: resolvedName,
      business_category: resolvedSector,
      sector: resolvedSector,
      business_type: resolvedType,
      business_model: resolvedType,
      has_production: stashed?.hasProduction ?? cat.production,
      has_inventory: resolvedType !== "service",
      has_raw_materials: stashed?.hasRawMaterials ?? cat.rawMaterials,
      has_expiry: stashed?.hasExpiry ?? cat.expiry,
      country: "Indonesia",
      currency: "IDR",
    });

    if (stashed?.logoDataUrl || stashed?.motto || stashed?.description) {
      try {
        await saveWorkspaceBranding(actorId, res.item.workspace_id, {
          logoDataUrl: stashed.logoDataUrl,
          motto: stashed.motto,
          description: stashed.description,
        });
      } catch {
        // Optional branding should not block workspace entry
      }
    }

    try {
      if (email.trim()) localStorage.removeItem(PENDING_REG_KEY(email));
    } catch { /* ignore */ }

    markOnboardingEligible(actorId);
    const sessionData = { token: "", actor_id: actorId, full_name: actorName || fullName || undefined };
    persistSession(sessionData);
    sessionStorage.setItem(`marketstudio.workspace:${actorId}`, res.item.workspace_id);
    onAuthenticated(sessionData);
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          actor_id: string;
          full_name: string;
          global_role?: string;
          pending_business_name?: string | null;
          workspace: { workspace_id: string; name: string } | null;
        };
      }>("auth/login", "", { email, password, remember_me: rememberMe, ...(requiresTotp ? { totp_code: totpCode } : {}) });

      const item = res.item;
      if (!item.workspace && item.global_role !== "SUPER_ADMIN") {
        await autoCompleteOnboarding(item.actor_id, item.full_name, item.pending_business_name);
      } else {
        const sessionData = { token: "", actor_id: item.actor_id, full_name: item.full_name };
        persistSession(sessionData);
        onAuthenticated(sessionData);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "admin_mfa_required") {
        setRequiresTotp(true);
        setTotpCode("");
      }
      setError(formatUserError(err, "Gagal masuk. Periksa email dan password Anda."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function handleLegacyLogin(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{ item: { actor_id: string } }>(
        "sessions",
        "",
        { actor_id: legacyActor, passcode: legacyPasscode, set_cookie: true },
      );
      const sessionData = { token: "", actor_id: res.item.actor_id };
      persistSession(sessionData);
      onAuthenticated(sessionData);
    } catch (err) {
      setError(formatUserError(err, "Identitas atau kode akses tidak valid."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submitRegister(skipIdentity: boolean) {
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: { user_id: string; email: string; verification_token?: string; pending_business_name?: string; login_allowed_without_verification?: boolean };
      }>("auth/register", "", {
        full_name: fullName,
        npwp,
        email,
        password,
        ...(regBusinessName.trim() ? { business_name: regBusinessName.trim() } : {}),
      });

      const cat = resolveSelectedCategory();
      try {
        if (email.trim()) {
          localStorage.setItem(
            PENDING_REG_KEY(email),
            JSON.stringify({
              businessName: regBusinessName.trim() || fullName.trim() || "Usaha Baru",
              sector: cat.sector,
              businessType: cat.model,
              hasProduction: cat.production,
              hasRawMaterials: cat.rawMaterials,
              hasExpiry: cat.expiry,
              ...(skipIdentity
                ? {}
                : {
                    logoDataUrl: regLogoDataUrl || undefined,
                    motto: regMotto.trim() || undefined,
                    description: regDescription.trim() || undefined,
                  }),
            }),
          );
        }
      } catch { /* ignore */ }

      const savedBname = res.item.pending_business_name || regBusinessName.trim();
      if (savedBname) setBusinessName(savedBname);
      if (res.item.login_allowed_without_verification) {
        setSuccess("Pendaftaran berhasil. Silakan masuk; email belum diverifikasi.");
        setMode("login");
        return;
      }
      if (res.item.verification_token) {
        setVerificationToken(res.item.verification_token);
        setSuccess("Akun berhasil dibuat! Lanjutkan verifikasi email untuk mengaktifkan ruang kerja.");
      } else {
        setVerificationToken("");
        setSuccess("Akun berhasil dibuat! Periksa kotak masuk email Anda untuk kode verifikasi.");
      }
      setMode("verify-email");
    } catch (err) {
      setError(formatUserError(err, "Pendaftaran gagal. Periksa format isian Anda."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function handleRegister(e: FormEvent) {
    e.preventDefault();
    void submitRegister(false);
  }

  async function handleVerifyEmail(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: { verified: boolean; user_id: string; email: string; full_name: string; pending_business_name?: string | null };
      }>("auth/verify-email", "", {
        token: verificationToken,
        ...(email.trim() ? { email: email.trim() } : {}),
      });

      setCurrentActorId(res.item.user_id);
      if (res.item.pending_business_name) setBusinessName(res.item.pending_business_name);
      await autoCompleteOnboarding(res.item.user_id, res.item.full_name, res.item.pending_business_name);
    } catch (err) {
      setError(formatUserError(err, "Verifikasi gagal atau token sudah kedaluwarsa."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{ item: { message: string; reset_token?: string | null } }>(
        "auth/forgot-password",
        "",
        { email },
      );
      setSuccess(res.item.message);
      setResetToken(res.item.reset_token ?? "");
      setMode("reset-password");
    } catch (err) {
      setError(formatUserError(err, "Permintaan reset password gagal."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{ item: { message: string } }>(
        "auth/reset-password",
        "",
        {
          token: resetToken,
          new_password: newPassword,
          ...(email.trim() ? { email: email.trim() } : {}),
        },
      );
      setSuccess(res.item.message);
      setMode("login");
    } catch (err) {
      setError(formatUserError(err, "Gagal mengatur ulang password."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function handleOnboarding(e: FormEvent) {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: { workspace_id: string; name: string; business_type: string };
      }>("auth/onboarding", "", {
        business_name: businessName,
        business_category: businessCategory,
        sector: businessCategory,
        business_type: businessType,
        business_model: businessType,
        has_production: hasProduction,
        has_inventory: hasInventory,
        has_raw_materials: hasRawMaterials,
        has_expiry: hasExpiry,
        country: "Indonesia",
        currency: "IDR",
      });

      markOnboardingEligible(currentActorId);
      const sessionData = { token: "", actor_id: currentActorId, full_name: fullName || undefined };
      persistSession(sessionData);
      sessionStorage.setItem(`marketstudio.workspace:${currentActorId}`, res.item.workspace_id);
      onAuthenticated(sessionData);
    } catch (err) {
      setError(formatUserError(err, "Gagal mendaftarkan usaha Anda."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full flex flex-col lg:flex-row overflow-hidden bg-[var(--surface)] text-[var(--text-primary)]">
      {/* LEFT PANEL — Canonical Ocean-Navy + Ocean-Teal Split Brand Stage */}
      <section
        aria-label="Identitas MarketStudio"
        className="relative hidden lg:flex lg:w-[44%] xl:w-[45%] min-h-screen flex-col justify-between overflow-hidden bg-gradient-to-br from-[#071B2B] via-[#0B2D41] to-[#126B79] text-white px-10 xl:px-14 py-10 select-none"
      >
        <div className="relative z-10 max-w-lg">
          <Link href="/" className="inline-flex items-center gap-3 mb-10 no-underline text-white">
            <BrandLogo size={38} variant="dark" />
            <span className="text-xl font-bold tracking-tight">MarketStudio</span>
          </Link>

          <h1 className="!text-[36px] xl:!text-[42px] !font-extrabold !leading-[1.12] tracking-tight !text-white m-0">
            Satu Ruang Kerja.
            <span className="block !text-[#B9E4E8] mt-1">Kendali Penuh Usaha.</span>
          </h1>

          <p className="mt-4 text-[15px] text-[#E3F3F7]/85 leading-relaxed max-w-md">
            Catat produk barang &amp; jasa, pantau biaya modal rata-rata, jaga margin, dan susun laporan keuangan tanpa aplikasi terpisah.
          </p>
        </div>

        {/* Clean Workspace Snapshot Illustration (matches actual MarketStudio UX) */}
        <div className="relative z-10 mt-8 rounded-2xl border border-white/15 bg-white/10 backdrop-blur-sm p-3 shadow-2xl">
          <div className="rounded-xl overflow-hidden bg-[var(--surface)] text-[var(--text-primary)] grid grid-cols-[118px_minmax(0,1fr)]">
            <div className="bg-[#071B2B] text-[#E3F3F7] p-3 flex flex-col gap-1.5 text-[10.5px]">
              <div className="font-bold text-white mb-2 flex items-center gap-1.5">
                <BrandLogo size={18} variant="dark" />
                <span className="truncate">MarketStudio</span>
              </div>
              <div className="text-[9px] uppercase tracking-wider text-[#93B4C4] mt-1">Operasional</div>
              <div className="px-2 py-1.5 rounded-md bg-[#EBF5F7] text-[#071B2B] font-semibold">Produk &amp; Jasa</div>
              <div className="px-2 py-1 text-[#93B4C4]">Pembelian</div>
              <div className="px-2 py-1 text-[#93B4C4]">Penjualan</div>
              <div className="px-2 py-1 text-[#93B4C4]">Persediaan</div>
            </div>
            <div className="p-3.5 bg-[#F2F5F6] grid gap-2.5">
              <div className="flex items-center justify-between bg-white px-2.5 py-2 rounded-lg border border-[#DCE6EA]">
                <div>
                  <div className="text-[11px] font-bold text-[#071B2B]">Katalog Usaha</div>
                  <div className="text-[9.5px] text-[#5C7481]">Contoh ilustrasi tampilan kerja</div>
                </div>
                <span className="px-2 py-1 rounded-md bg-[#167D8D] text-white text-[9.5px] font-semibold">
                  + Tambah
                </span>
              </div>
              <div className="bg-white rounded-lg border border-[#DCE6EA] divide-y divide-[#DCE6EA] text-[10px]">
                {[
                  ["Beras Premium 5 kg", "Rp 78.000", "15,06%"],
                  ["Minyak Goreng 1 L", "Rp 21.000", "17,42%"],
                  ["Jasa Antar Lokal", "Rp 15.000", "46,67%"],
                ].map(([n, p, m]) => (
                  <div key={n} className="grid grid-cols-[1.4fr_1fr_0.7fr] gap-2 px-2.5 py-1.5 items-center">
                    <span className="font-semibold truncate text-[#071B2B]">{n}</span>
                    <span className="text-right tabular-nums text-[#071B2B]">{p}</span>
                    <span className="text-right tabular-nums font-semibold text-[#167D8D]">{m}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 pt-6 flex items-center justify-between text-xs text-[#E3F3F7]/75">
          <span>Dirancang untuk pemilik usaha UMKM Indonesia</span>
          <Link href="/privasi" className="text-white/90 underline underline-offset-2">
            Privasi Data
          </Link>
        </div>
      </section>

      {/* RIGHT PANEL — Clean Direct Form Surface (no outer card, no duplicate mascot box) */}
      <main className="relative flex-1 min-h-screen flex items-center justify-center px-5 py-8 sm:px-10 bg-[var(--surface)] overflow-y-auto">
        <div className="w-full max-w-[460px] mx-auto">
          {/* Compact Mobile Header */}
          <div className="flex lg:hidden items-center justify-between mb-6 pb-4 border-b border-[var(--border)]">
            <Link href="/" className="inline-flex items-center gap-2.5 no-underline text-[var(--text-primary)]">
              <BrandLogo size={32} variant="light" />
              <span className="font-bold text-base tracking-tight">MarketStudio</span>
            </Link>
            <Link href="/privasi" className="text-xs text-[var(--text-muted)] underline">
              Privasi
            </Link>
          </div>

          <div className="mb-6">
            <h2 className="text-[24px] sm:text-[28px] font-bold text-[var(--text-primary)] tracking-tight leading-tight m-0">
              {mode === "login" && "Masuk ke MarketStudio"}
              {mode === "legacy-login" && "Akses Pengembang"}
              {mode === "register" && "Daftar Akun Baru"}
              {mode === "verify-email" && "Verifikasi Alamat Email"}
              {mode === "forgot-password" && "Lupa Kata Sandi"}
              {mode === "reset-password" && "Atur Ulang Kata Sandi"}
              {mode === "onboarding" && "Onboarding Profil Usaha"}
            </h2>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed m-0">
              {mode === "login" && "Kelola katalog, pencatatan harian, dan analisis usaha Anda."}
              {mode === "legacy-login" && "Masuk menggunakan identitas lokal atau test principal."}
              {mode === "register" && "Lengkapi tiga langkah singkat untuk menyiapkan ruang kerja usaha Anda."}
              {mode === "verify-email" && "Konfirmasi kepemilikan email untuk mengaktifkan akun."}
              {mode === "forgot-password" && "Kami akan mengirimkan instruksi reset ke email terdaftar."}
              {mode === "reset-password" && "Masukkan token dan kata sandi baru yang aman."}
              {mode === "onboarding" && "Daftarkan unit usaha Anda untuk mengaktifkan ruang kerja."}
            </p>
          </div>

          {error && (
            <div id="auth-error-alert" className="auth-alert error" role="alert">
              <AlertCircle size={16} aria-hidden className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="auth-alert success" role="status">
              <CheckCircle2 size={16} aria-hidden className="shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {mode === "login" && (
            <form onSubmit={handleLogin} className="auth-form">
              <div className="auth-field">
                <label htmlFor="login-email">Email</label>
                <div className="input-wrap">
                  <Mail size={17} className="input-icon" aria-hidden />
                  <input
                    id="login-email"
                    type="email"
                    required
                    aria-invalid={error ? "true" : undefined}
                    aria-describedby={error ? "auth-error-alert" : undefined}
                    placeholder="nama@usaha.id"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="login-password">Password</label>
                <div className="input-wrap">
                  <Lock size={17} className="input-icon" aria-hidden />
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    required
                    placeholder="Masukkan kata sandi"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="visibility-toggle"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Sembunyikan password" : "Lihat password"}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              {requiresTotp && (
                <div className="auth-field">
                  <label htmlFor="login-totp">Kode authenticator administrator</label>
                  <input
                    id="login-totp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={totpCode}
                    onChange={(event) => setTotpCode(event.target.value)}
                    required
                  />
                </div>
              )}

              <div className="auth-options-row">
                <label className="auth-checkbox-label" title="Menjaga sesi login tetap aktif tanpa menyimpan kata sandi di browser">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="auth-checkbox"
                  />
                  <span>Ingat saya</span>
                </label>
                {!registrationClosed && !trialRegistration && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      resetFeedback();
                      setMode("forgot-password");
                    }}
                  >
                    Lupa kata sandi?
                  </button>
                )}
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Memproses…" : "Masuk"}
              </button>

              <div className="auth-security-note">
                <span className="auth-security-divider" />
                <div className="auth-security-badge">
                  <ShieldCheck size={15} aria-hidden />
                  <span>Sesi aman melalui cookie terenkripsi (kata sandi tidak disimpan lokal).</span>
                </div>
              </div>

              <div className="auth-footer-text">
                {registrationClosed ? (
                  <div className="auth-alert" role="status" data-testid="closed-registration-notice">
                    <ShieldCheck size={16} aria-hidden />
                    <span>
                      Mode akses terbatas (admin-only): pendaftaran akun baru dan reset kata sandi mandiri
                      dinonaktifkan. Hubungi administrator sistem untuk pembuatan akun.
                    </span>
                  </div>
                ) : (
                  <>
                    Belum punya akun?{" "}
                    <button
                      type="button"
                      className="link-btn bold"
                      onClick={() => {
                        resetFeedback();
                        setRegStep(1);
                        setMode("register");
                      }}
                    >
                      Daftar
                    </button>
                  </>
                )}
                {allowDevAuth && (
                  <div className="auth-dev-switch">
                    <button
                      type="button"
                      className="link-btn subtle"
                      onClick={() => {
                        resetFeedback();
                        setMode("legacy-login");
                      }}
                    >
                      Masuk dengan identitas pengembang &rarr;
                    </button>
                  </div>
                )}
              </div>
            </form>
          )}

          {mode === "legacy-login" && allowDevAuth && (
            <form onSubmit={handleLegacyLogin} className="auth-form">
              <div className="auth-field">
                <label htmlFor="legacy-actor">Identitas</label>
                <div className="input-wrap">
                  <User size={17} className="input-icon" aria-hidden />
                  <input
                    id="legacy-actor"
                    type="text"
                    required
                    placeholder="superadmin / actor_id"
                    value={legacyActor}
                    onChange={(e) => setLegacyActor(e.target.value)}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="legacy-passcode">Kode akses</label>
                <div className="input-wrap">
                  <Lock size={17} className="input-icon" aria-hidden />
                  <input
                    id="legacy-passcode"
                    type="password"
                    required
                    placeholder="••••••••"
                    value={legacyPasscode}
                    onChange={(e) => setLegacyPasscode(e.target.value)}
                  />
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Memproses…" : "Masuk"}
              </button>

              <div className="auth-footer-text">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    resetFeedback();
                    setMode("login");
                  }}
                >
                  &larr; Kembali ke login akun utama
                </button>
              </div>
            </form>
          )}

          {mode === "register" && (
            <form onSubmit={handleRegister} className="auth-form" noValidate>
              {/* Crisp 3-Step Indicator */}
              <div className="grid gap-1.5 mb-1">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                  <span>Tahap {regStep} dari 3</span>
                  <span>
                    {regStep === 1
                      ? "Informasi Akun & Usaha"
                      : regStep === 2
                        ? "Personalisasi Usaha"
                        : "Identitas Usaha (Opsional)"}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
                  {[1, 2, 3].map((step) => (
                    <div
                      key={step}
                      className={`h-1.5 rounded-full ${step <= regStep ? "bg-[var(--primary)]" : "bg-[var(--surface-muted)]"}`}
                    />
                  ))}
                </div>
              </div>

              {regStep === 1 && (
                <>
                  <div className="auth-field">
                    <label htmlFor="reg-fullname">Nama Lengkap</label>
                    <div className="input-wrap">
                      <User size={17} className="input-icon" aria-hidden />
                      <input
                        id="reg-fullname"
                        type="text"
                        required
                        placeholder="Nama pemilik usaha"
                        value={fullName}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          setRegFieldErrors((p) => ({ ...p, fullName: "" }));
                        }}
                        autoComplete="name"
                      />
                    </div>
                    {regFieldErrors.fullName && (
                      <p className="text-xs text-[var(--danger-text)] m-0">{regFieldErrors.fullName}</p>
                    )}
                  </div>

                  <div className="auth-field">
                    <label htmlFor="reg-email">Alamat Email</label>
                    <div className="input-wrap">
                      <Mail size={17} className="input-icon" aria-hidden />
                      <input
                        id="reg-email"
                        type="email"
                        required
                        placeholder="pemilik@usaha.id"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setRegFieldErrors((p) => ({ ...p, email: "" }));
                        }}
                        autoComplete="email"
                      />
                    </div>
                    {regFieldErrors.email && (
                      <p className="text-xs text-[var(--danger-text)] m-0">{regFieldErrors.email}</p>
                    )}
                  </div>

                  <div className="auth-field">
                    <label htmlFor="reg-password">Kata Sandi</label>
                    <div className="input-wrap">
                      <Lock size={17} className="input-icon" aria-hidden />
                      <input
                        id="reg-password"
                        type={showPassword ? "text" : "password"}
                        required
                        placeholder="Min 8 karakter, huruf & angka"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setRegFieldErrors((p) => ({ ...p, password: "" }));
                        }}
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        className="visibility-toggle"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? "Sembunyikan password" : "Lihat password"}
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {regFieldErrors.password && (
                      <p className="text-xs text-[var(--danger-text)] m-0">{regFieldErrors.password}</p>
                    )}
                  </div>

                  <div className="auth-field">
                    <div className="field-split">
                      <label htmlFor="reg-business-name">Nama Usaha</label>
                      <span className="field-hint">Tampil pada ruang kerja</span>
                    </div>
                    <div className="input-wrap">
                      <Building2 size={17} className="input-icon" aria-hidden />
                      <input
                        id="reg-business-name"
                        type="text"
                        placeholder="Contoh: Warung Kopi Berkah"
                        value={regBusinessName}
                        onChange={(e) => setRegBusinessName(e.target.value)}
                        autoComplete="organization"
                      />
                    </div>
                  </div>

                  <div className="auth-field">
                    <div className="field-split">
                      <label htmlFor="reg-npwp">NPWP (15 atau 16 Digit)</label>
                      <span className="field-hint">Opsional</span>
                    </div>
                    <div className="input-wrap">
                      <FileText size={17} className="input-icon" aria-hidden />
                      <input
                        id="reg-npwp"
                        type="text"
                        placeholder="01.234.567.8-901.000 atau NIK 16 digit"
                        value={npwp}
                        onChange={(e) => {
                          setNpwp(e.target.value);
                          setRegFieldErrors((p) => ({ ...p, npwp: "" }));
                        }}
                      />
                    </div>
                    {regFieldErrors.npwp && (
                      <p className="text-xs text-[var(--danger-text)] m-0">{regFieldErrors.npwp}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    className="auth-submit-btn"
                    onClick={() => {
                      const errs: Record<string, string> = {};
                      if (!fullName.trim()) errs.fullName = "Nama lengkap wajib diisi.";
                      if (!email.trim() || !email.includes("@")) errs.email = "Masukkan alamat email yang valid.";
                      if (password.length < 8) errs.password = "Kata sandi minimal 8 karakter.";
                      if (npwp.trim() && !/^[0-9.\-]{15,20}$/.test(npwp.trim())) {
                        errs.npwp = "Format NPWP harus 15 atau 16 digit.";
                      }
                      setRegFieldErrors(errs);
                      if (Object.keys(errs).length === 0) setRegStep(2);
                    }}
                  >
                    Selanjutnya
                  </button>
                </>
              )}

              {regStep === 2 && (
                <>
                  <div className="grid gap-3">
                    <p className="text-xs text-[var(--text-secondary)] m-0">
                      Pilih bidang yang paling mendekati usaha Anda agar menu menyesuaikan (semua fitur tetap dapat diubah nanti di Pengaturan).
                    </p>
                    <div className="grid gap-3.5 max-h-[340px] overflow-y-auto pr-1">
                      {BUSINESS_CHIP_GROUPS.map((group) => (
                        <div key={group.group} className="grid gap-1.5">
                          <div className="text-[11px] font-semibold text-[var(--text-muted)] tracking-wide">
                            {group.group}
                          </div>
                          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={group.group}>
                            {group.options.map((opt) => {
                              const active = selectedChipId === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  onClick={() => {
                                    setSelectedChipId(opt.id);
                                    setBusinessType(opt.model);
                                  }}
                                  className={`!min-h-9 !px-3 !py-1.5 rounded-full text-xs font-medium border transition-colors ${
                                    active
                                      ? "!bg-[var(--primary)] !text-[var(--primary-fg)] !border-[var(--primary)] font-semibold"
                                      : "!bg-[var(--surface-elevated)] !text-[var(--text-primary)] !border-[var(--border)] hover:!border-[var(--primary)]"
                                  }`}
                                >
                                  {active && <Check size={13} aria-hidden />}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {selectedChipId === "custom" && (
                      <div className="grid gap-2.5 p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
                        <label className="text-xs font-semibold">
                          Tuliskan Bidang Usaha Anda
                          <input
                            type="text"
                            placeholder="Contoh: Percetakan & Sablon"
                            value={customSector}
                            onChange={(e) => setCustomSector(e.target.value)}
                          />
                        </label>
                        <label className="text-xs font-semibold">
                          Pola Aktivitas Utama
                          <select
                            value={customModel}
                            onChange={(e) => setCustomModel(e.target.value as "goods" | "service" | "hybrid")}
                          >
                            <option value="goods">Menjual Barang</option>
                            <option value="service">Menyediakan Jasa</option>
                            <option value="hybrid">Kombinasi Barang &amp; Jasa</option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      className="btn-secondary flex-1 py-2.5 rounded-xl text-xs font-semibold"
                      onClick={() => setRegStep(1)}
                    >
                      Kembali
                    </button>
                    <button
                      type="button"
                      className="auth-submit-btn flex-1"
                      onClick={() => setRegStep(3)}
                    >
                      Selanjutnya
                    </button>
                  </div>
                </>
              )}

              {regStep === 3 && (
                <>
                  <p className="text-xs text-[var(--text-secondary)] m-0">
                    Seluruh isian di tahap ini opsional. Anda dapat langsung melewatinya atau melengkapi kapan saja di Pengaturan.
                  </p>

                  <div className="flex items-center gap-3.5 p-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-elevated)]">
                    {regLogoDataUrl ? (
                      <img
                        src={regLogoDataUrl}
                        alt="Pratinjau logo usaha"
                        className="w-14 h-14 rounded-xl object-cover border border-[var(--border)] shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-[var(--surface-muted)] text-[var(--text-muted)] flex items-center justify-center shrink-0">
                        <ImagePlus size={20} aria-hidden />
                      </div>
                    )}
                    <div className="grid gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">Logo / Foto Usaha</span>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        aria-label="Unggah logo atau foto usaha"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            const url = await compressImageFile(f, 256);
                            setRegLogoDataUrl(url);
                            setError("");
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "Gagal memproses foto logo.");
                          }
                        }}
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="btn-secondary !min-h-8 !px-3 text-xs"
                          onClick={() => logoInputRef.current?.click()}
                        >
                          {regLogoDataUrl ? "Ganti Logo" : "Pilih Gambar"}
                        </button>
                        {regLogoDataUrl && (
                          <button
                            type="button"
                            className="ms-text-btn !text-[var(--danger-text)]"
                            onClick={() => setRegLogoDataUrl("")}
                          >
                            <Trash2 size={13} aria-hidden />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="auth-field">
                    <label htmlFor="reg-motto">Motto Usaha (opsional)</label>
                    <input
                      id="reg-motto"
                      type="text"
                      maxLength={120}
                      placeholder="Contoh: Segar setiap pagi, harga bersahabat"
                      value={regMotto}
                      onChange={(e) => setRegMotto(e.target.value)}
                    />
                  </div>

                  <div className="auth-field">
                    <label htmlFor="reg-description">Deskripsi Usaha (opsional)</label>
                    <textarea
                      id="reg-description"
                      rows={2}
                      maxLength={300}
                      placeholder="Gambaran singkat produk atau layanan utama Anda…"
                      value={regDescription}
                      onChange={(e) => setRegDescription(e.target.value)}
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      className="btn-secondary py-2.5 px-3 rounded-xl text-xs font-semibold"
                      onClick={() => setRegStep(2)}
                    >
                      Kembali
                    </button>
                    <button
                      type="button"
                      className="btn-secondary flex-1 py-2.5 rounded-xl text-xs font-semibold"
                      disabled={busy}
                      onClick={() => void submitRegister(true)}
                    >
                      Lewati &amp; Buat Akun
                    </button>
                    <button type="submit" className="auth-submit-btn flex-1" disabled={busy}>
                      {busy ? "Mendaftarkan…" : "Buat Akun"}
                    </button>
                  </div>
                </>
              )}

              <div className="auth-footer-text">
                Sudah memiliki akun?{" "}
                <button
                  type="button"
                  className="link-btn bold"
                  onClick={() => {
                    resetFeedback();
                    setMode("login");
                  }}
                >
                  Masuk
                </button>
              </div>
            </form>
          )}

          {mode === "verify-email" && (
            <form onSubmit={handleVerifyEmail} className="auth-form">
              <div className="auth-field">
                <label htmlFor="verify-token">Kode / Token Verifikasi Email</label>
                <div className="input-wrap">
                  <KeyRound size={17} className="input-icon" aria-hidden />
                  <input
                    id="verify-token"
                    type="text"
                    required
                    placeholder="Tempel token verifikasi di sini"
                    value={verificationToken}
                    onChange={(e) => setVerificationToken(e.target.value)}
                  />
                </div>
                <p className="field-tip">
                  {allowDevAuth && verificationToken
                    ? "Di lingkungan lokal/pengembangan, token otomatis terisi."
                    : "Masukkan kode verifikasi yang dikirimkan ke alamat email Anda."}
                </p>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Memverifikasi…" : "Verifikasi & Lanjutkan"}
              </button>

              <div className="auth-footer-text">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    resetFeedback();
                    setMode("login");
                  }}
                >
                  Kembali ke Login
                </button>
              </div>
            </form>
          )}

          {mode === "forgot-password" && (
            <form onSubmit={handleForgotPassword} className="auth-form">
              <div className="auth-field">
                <label htmlFor="forgot-email">Alamat Email Terdaftar</label>
                <div className="input-wrap">
                  <Mail size={17} className="input-icon" aria-hidden />
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    placeholder="nama@usaha.id"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Mengirimkan…" : "Kirim Instruksi Reset"}
              </button>

              <div className="auth-footer-text">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    resetFeedback();
                    setMode("login");
                  }}
                >
                  Batal dan Masuk
                </button>
              </div>
            </form>
          )}

          {mode === "reset-password" && (
            <form onSubmit={handleResetPassword} className="auth-form">
              <div className="auth-field">
                <label htmlFor="reset-token">Token Reset</label>
                <div className="input-wrap">
                  <KeyRound size={17} className="input-icon" aria-hidden />
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="reset-new-password">Kata Sandi Baru</label>
                <div className="input-wrap">
                  <Lock size={17} className="input-icon" aria-hidden />
                  <input
                    id="reset-new-password"
                    type={showNewPassword ? "text" : "password"}
                    required
                    placeholder="Min 8 karakter, huruf & angka"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="visibility-toggle"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    aria-label={showNewPassword ? "Sembunyikan password baru" : "Lihat password baru"}
                  >
                    {showNewPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Menyimpan…" : "Simpan Kata Sandi Baru"}
              </button>
            </form>
          )}

          {mode === "onboarding" && (
            <form onSubmit={handleOnboarding} className="auth-form">
              <div className="auth-field">
                <label htmlFor="onboarding-name">Nama Usaha / Bisnis</label>
                <div className="input-wrap">
                  <Building2 size={17} className="input-icon" aria-hidden />
                  <input
                    id="onboarding-name"
                    type="text"
                    required
                    placeholder="Contoh: Toko Berkah Mandiri"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                  />
                </div>
              </div>

              <div className="auth-field">
                <div className="field-split">
                  <label htmlFor="onboarding-category">Kategori Usaha</label>
                  <span className="field-hint">Sektor usaha</span>
                </div>
                <div className="input-wrap">
                  <input
                    id="onboarding-category"
                    list="sector-options"
                    type="text"
                    required
                    placeholder="Kuliner, Retail, Jasa Perbaikan, dll."
                    value={businessCategory}
                    onChange={(e) => setBusinessCategory(e.target.value)}
                  />
                  <datalist id="sector-options">
                    <option value="F&B / Kuliner" />
                    <option value="Retail / Toko Sembako" />
                    <option value="Jasa & Layanan" />
                    <option value="Produksi / Kerajinan" />
                    <option value="Agribisnis / Bahan Pangan" />
                  </datalist>
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="onboarding-type">Model Operasional Usaha</label>
                <select
                  id="onboarding-type"
                  value={businessType}
                  onChange={(e) => {
                    const val = e.target.value as "goods" | "service" | "hybrid";
                    setBusinessType(val);
                    if (val === "service") {
                      setHasInventory(false);
                      setHasRawMaterials(false);
                      setHasExpiry(false);
                    } else {
                      setHasInventory(true);
                    }
                  }}
                  className="auth-select"
                >
                  <option value="goods">Perdagangan Barang (Retail / Grosir)</option>
                  <option value="service">Jasa Murni (Service / Konsultasi)</option>
                  <option value="hybrid">Barang &amp; Jasa (Kombinasi / F&amp;B)</option>
                </select>
              </div>

              <div className="auth-field">
                <span className="text-[13px] font-semibold">Modul Adaptif Operasional</span>
                <p className="field-tip mt-0">
                  Pilih fitur yang relevan agar tampilan menyesuaikan kebutuhan usaha Anda (bisa diubah kapan saja).
                </p>
                <div className="capability-grid mt-1">
                  <label className="capability-toggle">
                    <input
                      type="checkbox"
                      checked={hasProduction}
                      onChange={(e) => setHasProduction(e.target.checked)}
                    />
                    <span className="text-xs leading-snug">
                      <strong className="block font-semibold">Produksi / Racikan</strong>
                      Olah bahan menjadi menu/produk jadi
                    </span>
                  </label>
                  <label className="capability-toggle">
                    <input
                      type="checkbox"
                      checked={hasInventory}
                      onChange={(e) => setHasInventory(e.target.checked)}
                    />
                    <span className="text-xs leading-snug">
                      <strong className="block font-semibold">Persediaan Stok</strong>
                      Pantau jumlah &amp; nilai stok barang
                    </span>
                  </label>
                  <label className="capability-toggle">
                    <input
                      type="checkbox"
                      checked={hasRawMaterials}
                      onChange={(e) => setHasRawMaterials(e.target.checked)}
                    />
                    <span className="text-xs leading-snug">
                      <strong className="block font-semibold">Bahan Baku</strong>
                      Kelola pembelian bahan terpisah
                    </span>
                  </label>
                  <label className="capability-toggle">
                    <input
                      type="checkbox"
                      checked={hasExpiry}
                      onChange={(e) => setHasExpiry(e.target.checked)}
                    />
                    <span className="text-xs leading-snug">
                      <strong className="block font-semibold">Kedaluwarsa (FEFO)</strong>
                      Prioritas batch kadaluarsa terdekat
                    </span>
                  </label>
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Menyiapkan Ruang Kerja…" : "Selesaikan Onboarding Usaha"}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
