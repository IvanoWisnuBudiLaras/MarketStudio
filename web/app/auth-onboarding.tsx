"use client";

import { useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from "lucide-react";
import { api, ApiError, formatUserError } from "./client";
import { useTheme } from "./theme";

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
  const { resolvedMode, setMode: setThemeMode } = useTheme();
  const running = useRef(false);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [success, setSuccess] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  const [legacyActor, setLegacyActor] = useState("");
  const [legacyPasscode, setLegacyPasscode] = useState("");

  const [fullName, setFullName] = useState("");
  const [regBusinessName, setRegBusinessName] = useState("");
  const [npwp, setNpwp] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [requiresTotp, setRequiresTotp] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [verificationToken, setVerificationToken] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [currentActorId, setCurrentActorId] = useState(initialActorId);
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [businessCategory, setBusinessCategory] = useState("F&B / Perdagangan");
  const [businessType, setBusinessType] = useState<"goods" | "service" | "hybrid">("hybrid");
  const [hasProduction, setHasProduction] = useState(false);
  const [hasInventory, setHasInventory] = useState(true);
  const [hasRawMaterials, setHasRawMaterials] = useState(false);
  const [hasExpiry, setHasExpiry] = useState(false);

  function resetFeedback() {
    setError("");
    setSuccess("");
  }

  function persistSession(data: { actor_id: string; full_name?: string }) {
    const safeMeta = JSON.stringify({ actor_id: data.actor_id, full_name: data.full_name });
    sessionStorage.setItem("marketstudio.session", safeMeta);
    localStorage.removeItem("marketstudio.session");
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
        setCurrentActorId(item.actor_id);
        if (item.pending_business_name) setBusinessName(item.pending_business_name);
        setMode("onboarding");
        setSuccess("Login berhasil. Lengkapi profil usaha Anda.");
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
        { actor_id: legacyActor, passcode: legacyPasscode, set_cookie: true }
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

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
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

      const savedBname = res.item.pending_business_name || regBusinessName.trim();
      if (savedBname) setBusinessName(savedBname);
      if (res.item.login_allowed_without_verification) {
        setSuccess("Pendaftaran berhasil. Silakan masuk; email belum diverifikasi.");
        setMode("login");
        return;
      }
      if (res.item.verification_token) {
        setVerificationToken(res.item.verification_token);
        setSuccess("Pendaftaran berhasil! Token verifikasi email telah dibuat.");
      } else {
        setVerificationToken("");
        setSuccess("Pendaftaran berhasil! Periksa kotak masuk email Anda untuk kode verifikasi.");
      }
      setMode("verify-email");
    } catch (err) {
      setError(formatUserError(err, "Pendaftaran gagal. Periksa format isian Anda."));
    } finally {
      running.current = false;
      setBusy(false);
    }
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
      setSuccess("Email terverifikasi! Silakan lengkapi profil usaha adaptif Anda.");
      setMode("onboarding");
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
        { email }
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
        }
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
    <div className="relative min-h-screen w-full flex flex-col lg:flex-row overflow-hidden bg-[var(--background)] text-[var(--text-primary)]">
      {/* PANEL KIRI: BRAND SHOWCASE & DASHBOARD MOCKUP */}
      <section
        aria-label="MarketStudio Showcase"
        className="relative hidden lg:flex lg:w-[54%] xl:w-[53%] min-h-screen flex-col justify-between overflow-hidden bg-gradient-to-br from-[#0835BE] via-[#1251E3] to-[#2563EB] text-white px-10 xl:px-14 pt-10 pb-0 select-none"
      >
        {/* Ambient Background Shapes */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-24 right-10 w-[440px] h-[440px] rounded-full bg-[var(--primary)]/30 blur-3xl" />
          <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 700 900" fill="none" preserveAspectRatio="none">
            <path d="M-80 260 C120 210, 310 120, 420 -40 L-80 -40 Z" fill="url(#topGlow)" />
            <path d="M-40 620 C160 440, 380 280, 720 120 L720 920 L-40 920 Z" fill="url(#midWave)" />
            <defs>
              <linearGradient id="topGlow" x1="0" y1="0" x2="420" y2="260" gradientUnits="userSpaceOnUse">
                <stop stopColor="var(--primary)" stopOpacity="0.35" />
                <stop offset="1" stopColor="var(--primary-hover)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="midWave" x1="100" y1="300" x2="650" y2="850" gradientUnits="userSpaceOnUse">
                <stop stopColor="var(--sidebar-bg)" stopOpacity="0.45" />
                <stop offset="1" stopColor="var(--primary)" stopOpacity="0.1" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        {/* Konten Atas: Logo + Headline */}
        <div className="relative z-10 max-w-lg pt-2">
          <div className="flex items-center gap-3.5 mb-9">
            <div className="w-14 h-14 rounded-2xl overflow-hidden shadow-[0_12px_28px_-6px_rgba(0,82,255,0.45)] border border-white/25 flex items-center justify-center shrink-0">
              <Image
                src="/marketstudio-mark.png"
                width={56}
                height={56}
                alt="MarketStudio"
                priority
                className="w-full h-full object-cover"
              />
            </div>
            <span className="text-[28px] xl:text-[32px] font-extrabold tracking-tight text-white">
              MarketStudio
            </span>
          </div>

          <h1 className="text-[40px] xl:text-[48px] font-extrabold leading-[1.12] tracking-tight">
            <span className="block text-white">One Studio.</span>
            <span className="relative inline-block text-[var(--primary-subtle)]">
              Every Market.
              <svg className="absolute -bottom-2.5 left-0 w-[44%] h-3 overflow-visible" viewBox="0 0 140 14" fill="none">
                <path d="M2 11 C38 3, 95 2, 138 6" stroke="var(--primary-subtle)" strokeWidth="3.8" strokeLinecap="round" />
              </svg>
            </span>
          </h1>

          <p className="mt-6 text-[15px] xl:text-[16px] text-blue-100/90 leading-relaxed max-w-[390px] font-medium">
            Kelola bisnis, tentukan harga yang tepat, dan jalankan promosi dengan lebih efektif.
          </p>
        </div>

        {/* Konten Bawah: Mockup Dashboard Miring */}
        <div className="relative z-10 mt-8 xl:mt-10 -mb-6 pr-8 xl:pr-14">
          <svg className="absolute -top-7 right-12 xl:right-20 w-10 h-10 text-white/95 z-20" viewBox="0 0 44 44" fill="none" aria-hidden="true">
            <path d="M12 18L15 7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            <path d="M22 22L31 13" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            <path d="M27 31L39 28" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>

          <div className="relative -rotate-[5deg] origin-bottom-left bg-white/25 backdrop-blur-md p-2.5 rounded-[26px] border border-white/40 shadow-[0_24px_60px_-12px_rgba(6,26,92,0.45)] transition-transform duration-300 hover:-rotate-[3.5deg]">
            <div className="flex rounded-[18px] overflow-hidden bg-[var(--canvas)] text-[var(--text-primary)] shadow-inner">
              {/* Mini Sidebar Kiri */}
              <div className="w-[31%] bg-gradient-to-b from-[var(--sidebar-bg)] to-[var(--sidebar-bg)] text-white p-3.5 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-5">
                    <div className="w-6 h-6 rounded-lg overflow-hidden shrink-0">
                      <Image src="/marketstudio-mark.png" width={24} height={24} alt="" className="w-full h-full object-cover" />
                    </div>
                    <span className="text-[11px] font-bold tracking-tight truncate">MarketStudio</span>
                  </div>

                  <div className="space-y-1.5 text-[10.5px] font-medium">
                    <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-gradient-to-r from-[var(--primary)]/60 to-[var(--accent)]/35 border border-white/20 text-white font-semibold shadow-sm">
                      <span>Dashboard</span>
                    </div>
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-blue-200/85">
                      <span>Produk</span>
                    </div>
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-blue-200/85">
                      <span>Harga</span>
                    </div>
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-blue-200/85">
                      <span>Promosi</span>
                    </div>
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-blue-200/85">
                      <span>Laporan</span>
                    </div>
                  </div>
                </div>
                <div className="h-4" />
              </div>

              {/* Mini Konten Kanan */}
              <div className="w-[69%] p-4 bg-gradient-to-br from-[var(--surface)] to-[var(--surface-muted)]">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-200" />
                    <span className="w-2 h-2 rounded-full bg-blue-200/80" />
                    <span className="w-2 h-2 rounded-full bg-blue-200/60" />
                  </div>
                  <div className="w-20 h-2.5 rounded-full bg-blue-100/90" />
                </div>

                <div className="mb-3">
                  <div className="text-[13px] xl:text-[14px] font-extrabold text-[var(--text-primary)] leading-tight">
                    Halo, Pemilik Usaha!
                  </div>
                  <p className="text-[9px] text-slate-500 mt-0.5">Kelola bisnismu lebih mudah bersama MarketStudio.</p>
                </div>

                <div className="grid grid-cols-3 gap-2 mb-3">
                  <div className="rounded-xl bg-[var(--primary-subtle)] p-2.5 flex flex-col items-center text-center border border-[var(--border)]">
                    <span className="text-[9.5px] font-bold text-[var(--text-primary)] leading-tight">Kelola<br />Produk</span>
                  </div>
                  <div className="rounded-xl bg-[var(--surface-elevated)] p-2.5 flex flex-col items-center text-center border border-[var(--border)]">
                    <span className="text-[9.5px] font-bold text-[var(--text-primary)] leading-tight">Atur<br />Harga</span>
                  </div>
                  <div className="rounded-xl bg-[var(--secondary)] p-2.5 flex flex-col items-center text-center border border-[var(--border)]">
                    <span className="text-[9.5px] font-bold text-[var(--text-primary)] leading-tight">Buat<br />Promosi</span>
                  </div>
                </div>

                <div className="rounded-xl bg-white p-2.5 shadow-sm border border-slate-100">
                  <div className="text-[10px] font-bold text-[var(--text-primary)] mb-1.5">Performa Bisnis</div>
                  <svg className="w-full h-14" viewBox="0 0 240 60" fill="none" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="60" gradientUnits="userSpaceOnUse">
                        <stop stopColor="var(--chart-1)" stopOpacity="0.28" />
                        <stop offset="1" stopColor="var(--chart-1)" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <path d="M4 50 C25 46, 35 48, 52 44 C72 40, 82 24, 102 27 C122 30, 132 37, 152 29 C170 22, 180 12, 198 18 C212 22, 222 14, 234 9 L234 58 L4 58 Z" fill="url(#chartFill)" />
                    <path d="M4 50 C25 46, 35 48, 52 44 C72 40, 82 24, 102 27 C122 30, 132 37, 152 29 C170 22, 180 12, 198 18 C212 22, 222 14, 234 9" stroke="#2563EB" strokeWidth="2.2" strokeLinecap="round" />
                    <circle cx="234" cy="9" r="3.5" fill="var(--chart-1)" stroke="var(--surface)" strokeWidth="1.5" />
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Gelombang Biru Muda Halus di Pojok Kiri Bawah */}
        <svg aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 w-full h-36 z-20" viewBox="0 0 700 160" fill="none" preserveAspectRatio="none">
          <path d="M-20 45 C80 25, 165 110, 290 140 C420 172, 540 125, 700 85 L700 165 L-20 165 Z" fill="var(--primary)" fillOpacity="0.42" />
          <path d="M-20 115 C110 70, 240 125, 390 148 C520 165, 620 130, 700 105 L700 165 L-20 165 Z" fill="var(--primary-subtle)" fillOpacity="0.45" />
        </svg>

        {/* Kurva Pemisah Vertikal Melengkung */}
        <svg aria-hidden="true" className="pointer-events-none absolute top-0 right-[-1px] h-full w-20 xl:w-28 z-30 text-[var(--background)]" viewBox="0 0 110 900" fill="none" preserveAspectRatio="none">
          <path d="M110 0 L52 0 C-8 250, -8 650, 18 900 L110 900 Z" fill="currentColor" />
        </svg>
      </section>

      {/* PANEL KANAN: AUTHENTICATION FORM (Tanpa Outer Card) */}
      <main className="relative flex-1 min-h-screen flex items-center justify-center px-6 py-10 sm:px-10 overflow-hidden bg-[var(--background)]">
        <button
          type="button"
          className="icon-btn absolute top-4 right-4 z-20"
          aria-label={resolvedMode === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap"}
          title={resolvedMode === "dark" ? "Mode Terang" : "Mode Gelap"}
          onClick={() => setThemeMode(resolvedMode === "dark" ? "light" : "dark")}
        >
          {resolvedMode === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
        </button>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-20 -right-16 w-72 h-72 rounded-full bg-[var(--brand-soft)] opacity-60 blur-2xl" />
          <div className="absolute -bottom-24 -right-12 w-80 h-80 rounded-full bg-[var(--brand-soft)] opacity-50 blur-2xl" />
        </div>

        <div className="relative z-10 w-full max-w-[420px] mx-auto">
          <div className="flex flex-col items-center text-center mb-8">
            <div className="w-16 h-16 rounded-[18px] overflow-hidden shadow-[0_12px_28px_-6px_rgba(37,99,235,0.45)] border border-white/40 flex items-center justify-center mb-5">
              <Image
                src="/marketstudio-mark.png"
                width={64}
                height={64}
                alt="MarketStudio"
                priority
                className="w-full h-full object-cover"
              />
            </div>

            <h2 className="text-[28px] sm:text-[32px] font-semibold text-[var(--text-primary)] tracking-tight leading-tight">
              {mode === "login" && "Masuk ke MarketStudio"}
              {mode === "legacy-login" && "Akses Pengembang"}
              {mode === "register" && "Daftar Akun Baru"}
              {mode === "verify-email" && "Verifikasi Alamat Email"}
              {mode === "forgot-password" && "Lupa Kata Sandi"}
              {mode === "reset-password" && "Atur Ulang Kata Sandi"}
              {mode === "onboarding" && "Onboarding Profil Usaha"}
            </h2>
            <p className="mt-2 text-[14.5px] text-[var(--text-muted)] leading-relaxed max-w-[340px]">
              {mode === "login" && "Kelola bisnismu, atur harga, dan jalankan promosi dengan lebih mudah."}
              {mode === "legacy-login" && "Masuk menggunakan identitas lokal atau test principal."}
              {mode === "register" && "Satu akun untuk seluruh studio dan identitas usaha Anda."}
              {mode === "verify-email" && "Konfirmasi kepemilikan email untuk mengaktifkan akun."}
              {mode === "forgot-password" && "Kami akan mengirimkan token reset ke email Anda."}
              {mode === "reset-password" && "Masukkan token dan kata sandi baru yang aman."}
              {mode === "onboarding" && "Daftarkan unit usaha Anda untuk mengaktifkan ruang kerja."}
            </p>
            {(mode === "login" || mode === "register") && <Link href="/privasi" target="_blank" rel="noopener">Pemberitahuan privasi</Link>}
          </div>

          {error && (
            <div id="auth-error-alert" className="auth-alert error" role="alert">
              <AlertCircle size={16} aria-hidden />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="auth-alert success" role="status">
              <CheckCircle2 size={16} aria-hidden />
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
                    placeholder="Masukkan email kamu"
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
                    placeholder="Masukkan password kamu"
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
                  <input id="login-totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
                    maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value)} required />
                </div>
              )}

              <div className="auth-options-row">
                <label className="auth-checkbox-label">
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
                  <span>Akses aman untuk para pemilik usaha.</span>
                </div>
              </div>

              <div className="auth-footer-text">
                {registrationClosed ? (
                  <div className="auth-alert" role="status" data-testid="closed-registration-notice">
                    <ShieldCheck size={16} aria-hidden />
                    <span>
                      Mode akses terbatas (admin-only): pendaftaran akun baru dan reset kata sandi mandiri
                      dinonaktifkan. Hubungi administrator sistem untuk pembuatan atau pemulihan akun.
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
                        setMode("register");
                      }}
                    >
                      Daftar
                    </button>
                  </>
                )}
                {devAuthEnabled && process.env.NEXT_PUBLIC_MARKETSTUDIO_ENV !== "production" && (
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

          {mode === "legacy-login" && (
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
            <form onSubmit={handleRegister} className="auth-form">
              <div className="auth-field">
                <label htmlFor="reg-fullname">Nama Lengkap</label>
                <div className="input-wrap">
                  <User size={17} className="input-icon" aria-hidden />
                  <input
                    id="reg-fullname"
                    type="text"
                    required
                    placeholder="Nama Pemilik Usaha"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    autoComplete="name"
                  />
                </div>
              </div>

              <div className="auth-field">
                <div className="field-split">
                  <label htmlFor="reg-business-name">Nama Usaha</label>
                  <span className="field-hint">Bisa dilengkapi di onboarding</span>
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
                  <span className="field-hint">Opsional · validasi format lokal</span>
                </div>
                <div className="input-wrap">
                  <FileText size={17} className="input-icon" aria-hidden />
                  <input
                    id="reg-npwp"
                    type="text"
                    placeholder="01.234.567.8-901.000 atau NIK 16 digit"
                    value={npwp}
                    onChange={(e) => setNpwp(e.target.value)}
                  />
                </div>
                <p className="field-tip">
                  Format struktural diverifikasi lokal (tanpa klaim verifikasi DJP eksternal).
                </p>
              </div>

              <div className="auth-field">
                <label htmlFor="reg-email">Alamat Email</label>
                <div className="input-wrap">
                  <Mail size={17} className="input-icon" aria-hidden />
                  <input
                    id="reg-email"
                    type="email"
                    required
                    placeholder="pemilik@usaha.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="reg-password">Kata Sandi</label>
                <div className="input-wrap">
                  <Lock size={17} className="input-icon" aria-hidden />
                  <input
                    id="reg-password"
                    type={showPassword ? "text" : "password"}
                    required
                    placeholder="Min 8 karakter, kombinasi huruf & angka"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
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
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Mendaftarkan…" : "Buat Akun"}
              </button>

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
                  {devAuthEnabled && verificationToken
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
                    placeholder="nama@bisnis.id"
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
                    <option value="F&amp;B / Kuliner" />
                    <option value="Retail / Toko Sembako" />
                    <option value="Jasa &amp; Layanan" />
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

              <div className="form-row-grid">
                <div className="auth-field">
                  <label>Negara</label>
                  <input type="text" readOnly value="Indonesia" className="auth-input-readonly" />
                </div>
                <div className="auth-field">
                  <label>Mata Uang</label>
                  <input type="text" readOnly value="IDR (Rupiah)" className="auth-input-readonly" />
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
