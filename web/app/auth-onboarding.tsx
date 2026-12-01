"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import {
  AlertCircle,
  BarChart3,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Home,
  KeyRound,
  Layers,
  Lock,
  Mail,
  Megaphone,
  Package,
  ShieldCheck,
  Tag,
  TrendingUp,
  User,
} from "lucide-react";
import { api, ApiError } from "./client";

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
  onAuthenticated: (session: { token: string; actor_id: string; full_name?: string }) => void;
}

export function AuthOnboardingModal({
  initialMode = "login",
  onAuthenticated,
}: AuthOnboardingProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  // Legacy Principal State
  const [legacyActor, setLegacyActor] = useState("");
  const [legacyPasscode, setLegacyPasscode] = useState("");

  // Register state
  const [fullName, setFullName] = useState("");
  const [npwp, setNpwp] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Email verification state
  const [verificationToken, setVerificationToken] = useState("");

  // Reset password state
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // Business Onboarding state
  const [authToken, setAuthToken] = useState<string>("");
  const [currentActorId, setCurrentActorId] = useState<string>("");
  const [businessName, setBusinessName] = useState("");
  const [businessCategory, setBusinessCategory] = useState("F&B / Perdagangan");
  const [businessType, setBusinessType] = useState<"goods" | "service" | "hybrid">("hybrid");

  function resetFeedback() {
    setError("");
    setSuccess("");
  }

  function persistSession(data: { token: string; actor_id: string; full_name?: string }) {
    const serialized = JSON.stringify(data);
    sessionStorage.setItem("marketstudio.session", serialized);
    if (rememberMe) {
      localStorage.setItem("marketstudio.session", serialized);
    } else {
      localStorage.removeItem("marketstudio.session");
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          token: string;
          actor_id: string;
          full_name: string;
          workspace: { workspace_id: string; name: string } | null;
        };
      }>("auth/login", "", { email, password });

      const item = res.item;
      if (!item.workspace) {
        setAuthToken(item.token);
        setCurrentActorId(item.actor_id);
        setMode("onboarding");
        setSuccess("Login berhasil. Lengkapi profil usaha Anda.");
      } else {
        const sessionData = { token: item.token, actor_id: item.actor_id, full_name: item.full_name };
        persistSession(sessionData);
        onAuthenticated(sessionData);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal masuk. Periksa email dan password Anda.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLegacyLogin(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: { token: string; actor_id: string };
      }>("sessions", "", { actor_id: legacyActor, passcode: legacyPasscode });
      const item = res.item;
      persistSession(item);
      onAuthenticated(item);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Identitas atau kode akses tidak valid.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          user_id: string;
          email: string;
          verification_token: string;
        };
      }>("auth/register", "", {
        full_name: fullName,
        npwp,
        email,
        password,
      });

      setVerificationToken(res.item.verification_token);
      setSuccess("Pendaftaran berhasil! Token verifikasi email telah dibuat.");
      setMode("verify-email");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Pendaftaran gagal. Periksa format isian Anda.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEmail(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          verified: boolean;
          user_id: string;
          email: string;
          full_name: string;
          session_token: string;
        };
      }>("auth/verify-email", "", { token: verificationToken });

      const item = res.item;
      setAuthToken(item.session_token);
      setCurrentActorId(item.user_id);
      setSuccess("Email terverifikasi! Silakan daftarkan identitas usaha Anda.");
      setMode("onboarding");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verifikasi gagal atau token sudah kedaluwarsa.");
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          message: string;
          reset_token: string | null;
        };
      }>("auth/forgot-password", "", { email });

      setSuccess(res.item.message);
      if (res.item.reset_token) {
        setResetToken(res.item.reset_token);
        setMode("reset-password");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Permintaan reset password gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: { message: string };
      }>("auth/reset-password", "", {
        token: resetToken,
        new_password: newPassword,
      });

      setSuccess(res.item.message);
      setMode("login");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal mengatur ulang password.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOnboarding(e: FormEvent) {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const res = await api<{
        item: {
          workspace_id: string;
          name: string;
          business_type: string;
        };
      }>("auth/onboarding", authToken, {
        business_name: businessName,
        business_category: businessCategory,
        business_type: businessType,
        country: "Indonesia",
        currency: "IDR",
      });

      const sessionData = {
        token: authToken,
        actor_id: currentActorId,
      };
      persistSession(sessionData);
      sessionStorage.setItem(`marketstudio.workspace:${currentActorId}`, res.item.workspace_id);
      onAuthenticated(sessionData);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal mendaftarkan usaha Anda.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-split-shell">
      {/* Left Panel (52%): Branding & Product Showcase */}
      <aside className="auth-brand-panel" aria-label="MarketStudio Showcase">
        <div className="auth-brand-decor-circle auth-brand-decor-1" aria-hidden="true" />
        <div className="auth-brand-decor-circle auth-brand-decor-2" aria-hidden="true" />

        <div className="auth-brand-inner">
          <div className="auth-brand-top">
            <div className="auth-brand-mark-wrap">
              <Image
                src="/marketstudio-mark.png"
                width={32}
                height={32}
                alt="MarketStudio"
                priority
                className="auth-brand-mark"
              />
            </div>
            <span className="auth-brand-wordmark">MarketStudio</span>
          </div>

          <div className="auth-brand-copy">
            <h1 className="auth-tagline">
              One Studio.
              <br />
              <span>Every Market.</span>
            </h1>
            <p className="auth-brand-desc">
              Kelola bisnis, tentukan harga yang tepat, dan jalankan promosi dengan lebih efektif.
            </p>
          </div>

          {/* Decorative Bento Grid Dashboard Illustration */}
          <div className="auth-showcase-wrap" aria-hidden="true">
            <div className="auth-showcase-accents">
              <span />
              <span />
              <span />
            </div>
            <div className="auth-showcase-card">
            <div className="showcase-sidebar">
              <div className="showcase-brand-mini">
                <Image src="/marketstudio-mark.png" width={18} height={18} alt="" />
                <span>MarketStudio</span>
              </div>
              <div className="showcase-nav-list">
                <div className="showcase-nav-item active">
                  <Home size={13} />
                  <span>Dashboard</span>
                </div>
                <div className="showcase-nav-item">
                  <Tag size={13} />
                  <span>Produk</span>
                </div>
                <div className="showcase-nav-item">
                  <Layers size={13} />
                  <span>Harga</span>
                </div>
                <div className="showcase-nav-item">
                  <Megaphone size={13} />
                  <span>Promosi</span>
                </div>
                <div className="showcase-nav-item">
                  <BarChart3 size={13} />
                  <span>Laporan</span>
                </div>
              </div>
            </div>

            <div className="showcase-main">
              <div className="showcase-greeting">
                <div className="showcase-greeting-title">Halo, Pemilik Usaha!</div>
                <div className="showcase-greeting-sub">
                  Kelola bisnismu lebih mudah bersama MarketStudio.
                </div>
              </div>

              <div className="showcase-bento-grid">
                <div className="showcase-tile tile-blue">
                  <div className="tile-icon-box">
                    <Package size={15} />
                  </div>
                  <span>Kelola Produk</span>
                </div>
                <div className="showcase-tile tile-sky">
                  <div className="tile-icon-box">
                    <Tag size={15} />
                  </div>
                  <span>Atur Harga</span>
                </div>
                <div className="showcase-tile tile-emerald">
                  <div className="tile-icon-box">
                    <Megaphone size={15} />
                  </div>
                  <span>Buat Promosi</span>
                </div>
              </div>

              <div className="showcase-chart-card">
                <div className="showcase-chart-head">
                  <TrendingUp size={13} />
                  <span>Performa Bisnis</span>
                </div>
                <svg viewBox="0 0 260 54" className="showcase-sparkline" fill="none">
                  <defs>
                    <linearGradient id="msSparkFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#2563EB" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M0 44 C30 42, 42 28, 70 30 C98 32, 112 40, 142 24 C172 8, 196 26, 224 14 C238 8, 250 6, 260 5 L260 54 L0 54 Z"
                    fill="url(#msSparkFill)"
                  />
                  <path
                    d="M0 44 C30 42, 42 28, 70 30 C98 32, 112 40, 142 24 C172 8, 196 26, 224 14 C238 8, 250 6, 260 5"
                    stroke="#2563EB"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                  <circle cx="256" cy="6" r="3.5" fill="#2563EB" />
                </svg>
              </div>
            </div>
          </div>
          </div>
        </div>

        {/* Curved Wave Divider */}
        <svg
          className="auth-wave-divider"
          viewBox="0 0 80 900"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M80 0 L80 900 L18 900 C56 720, 4 540, 32 360 C56 200, 12 100, 44 0 Z"
            fill="#FFFFFF"
          />
        </svg>
      </aside>

      {/* Right Panel (48%): Authentication Form (No Outer Card) */}
      <main className="auth-form-panel">
        <div className="auth-form-wave auth-form-wave-top" aria-hidden="true" />
        <div className="auth-form-wave auth-form-wave-bottom" aria-hidden="true" />
        <div className="auth-form-container">
          <div className="auth-form-header">
            <div className="auth-form-logo-badge">
              <Image
                src="/marketstudio-mark.png"
                width={34}
                height={34}
                alt="MarketStudio"
                priority
              />
            </div>
            <h2 className="auth-title">
              {mode === "login" && "Masuk ke MarketStudio"}
              {mode === "legacy-login" && "Akses Pengembang"}
              {mode === "register" && "Daftar Akun Baru"}
              {mode === "verify-email" && "Verifikasi Alamat Email"}
              {mode === "forgot-password" && "Lupa Kata Sandi"}
              {mode === "reset-password" && "Atur Ulang Kata Sandi"}
              {mode === "onboarding" && "Onboarding Profil Usaha"}
            </h2>
            <p className="auth-subtitle">
              {mode === "login" && "Kelola bisnismu, atur harga, dan jalankan promosi dengan lebih mudah."}
              {mode === "legacy-login" && "Masuk menggunakan identitas lokal atau test principal."}
              {mode === "register" && "Satu akun untuk seluruh studio dan identitas usaha Anda."}
              {mode === "verify-email" && "Konfirmasi kepemilikan email untuk mengaktifkan akun."}
              {mode === "forgot-password" && "Kami akan mengirimkan token reset ke email Anda."}
              {mode === "reset-password" && "Masukkan token dan kata sandi baru yang aman."}
              {mode === "onboarding" && "Daftarkan unit usaha Anda untuk mengaktifkan ruang kerja."}
            </p>
          </div>

          {error && (
            <div className="auth-alert error" role="alert">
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

          {/* 1. Login Form */}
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
                {process.env.NEXT_PUBLIC_MARKETSTUDIO_ENV !== "production" && (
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

          {/* 1b. Legacy Principal Login (Dev & E2E) */}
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

          {/* 2. Register Form */}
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
                  <label htmlFor="reg-npwp">NPWP (15 atau 16 Digit)</label>
                  <span className="field-hint">Validasi format lokal</span>
                </div>
                <div className="input-wrap">
                  <FileText size={17} className="input-icon" aria-hidden />
                  <input
                    id="reg-npwp"
                    type="text"
                    required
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

          {/* 3. Verify Email Form */}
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
                  Di lingkungan lokal/pengembangan, token otomatis terisi dari pembuatan akun.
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

          {/* 4. Forgot Password */}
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

          {/* 5. Reset Password */}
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
                    type="password"
                    required
                    placeholder="Min 8 karakter, huruf & angka"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? "Menyimpan…" : "Simpan Kata Sandi Baru"}
              </button>
            </form>
          )}

          {/* 6. Business Onboarding Flow (One Account, One Business) */}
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
                <label htmlFor="onboarding-category">Kategori Usaha</label>
                <div className="input-wrap">
                  <input
                    id="onboarding-category"
                    type="text"
                    required
                    placeholder="Kuliner, Retail, Jasa Perbaikan, dll."
                    value={businessCategory}
                    onChange={(e) => setBusinessCategory(e.target.value)}
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="onboarding-type">Model Operasional Usaha</label>
                <select
                  id="onboarding-type"
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value as "goods" | "service" | "hybrid")}
                  className="auth-select"
                >
                  <option value="goods">Perdagangan Barang (Retail / Grosir)</option>
                  <option value="service">Jasa Murni (Service / Konsultasi)</option>
                  <option value="hybrid">Barang & Jasa (Kombinasi / F&B)</option>
                </select>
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
