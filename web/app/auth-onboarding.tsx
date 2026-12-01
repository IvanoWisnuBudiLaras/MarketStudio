"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
  AlertCircle,
  FileText,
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
        sessionStorage.setItem(
          "marketstudio.session",
          JSON.stringify({ token: item.token, actor_id: item.actor_id, full_name: item.full_name })
        );
        onAuthenticated({ token: item.token, actor_id: item.actor_id, full_name: item.full_name });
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
      sessionStorage.setItem("marketstudio.session", JSON.stringify(item));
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
      sessionStorage.setItem("marketstudio.session", JSON.stringify(sessionData));
      sessionStorage.setItem(`marketstudio.workspace:${currentActorId}`, res.item.workspace_id);
      onAuthenticated(sessionData);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal mendaftarkan usaha Anda.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-overlay">
      <div className="auth-container">
        {/* Brand Header */}
        <div className="auth-header">
          <Image
            src="/marketstudio-logo-navy.png"
            width={160}
            height={44}
            alt="MarketStudio"
            priority
            className="auth-logo"
          />
          <h2 className="auth-title">
            {mode === "login" && "Masuk ke Akun MarketStudio"}
            {mode === "legacy-login" && "Masuk dengan Kredensial Pengembang"}
            {mode === "register" && "Daftar Akun Baru"}
            {mode === "verify-email" && "Verifikasi Alamat Email"}
            {mode === "forgot-password" && "Lupa Kata Sandi"}
            {mode === "reset-password" && "Atur Ulang Kata Sandi"}
            {mode === "onboarding" && "Onboarding Profil Usaha"}
          </h2>
          <p className="auth-subtitle">
            {mode === "login" && "Kelola bisnis, pembukuan, dan kecerdasan pasar Anda."}
            {mode === "legacy-login" && "Akses langsung menggunakan identitas lokal atau test principal."}
            {mode === "register" && "Satu akun untuk seluruh studio dan identitas usaha Anda."}
            {mode === "verify-email" && "Konfirmasi kepemilikan email untuk mengaktifkan akun."}
            {mode === "forgot-password" && "Kami akan mengirimkan token reset ke email Anda."}
            {mode === "reset-password" && "Masukkan token dan password baru yang aman."}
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
              <label htmlFor="login-email">Email Terdaftar</label>
              <div className="input-wrap">
                <Mail size={16} className="input-icon" aria-hidden />
                <input
                  id="login-email"
                  type="email"
                  required
                  placeholder="pemilik@bisnis.id"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </div>
            </div>

            <div className="auth-field">
              <div className="field-split">
                <label htmlFor="login-password">Kata Sandi</label>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    resetFeedback();
                    setMode("forgot-password");
                  }}
                >
                  Lupa sandi?
                </button>
              </div>
              <div className="input-wrap">
                <Lock size={16} className="input-icon" aria-hidden />
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="••••••••"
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
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button type="submit" className="auth-submit-btn" disabled={busy}>
              {busy ? "Memproses…" : "Masuk ke MarketStudio"}
            </button>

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
                Daftar sekarang
              </button>
              <div style={{ marginTop: "10px" }}>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    resetFeedback();
                    setMode("legacy-login");
                  }}
                >
                  Masuk dengan identitas pengembang &rarr;
                </button>
              </div>
            </div>
          </form>
        )}

        {/* 1b. Legacy Principal Login (Dev & E2E) */}
        {mode === "legacy-login" && (
          <form onSubmit={handleLegacyLogin} className="auth-form">
            <div className="auth-field">
              <label htmlFor="legacy-actor">Identitas</label>
              <div className="input-wrap">
                <User size={16} className="input-icon" aria-hidden />
                <input
                  id="legacy-actor"
                  type="text"
                  required
                  placeholder="synthetic_owner / actor_id"
                  value={legacyActor}
                  onChange={(e) => setLegacyActor(e.target.value)}
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="legacy-passcode">Kode akses</label>
              <div className="input-wrap">
                <Lock size={16} className="input-icon" aria-hidden />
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
                <User size={16} className="input-icon" aria-hidden />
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
                <FileText size={16} className="input-icon" aria-hidden />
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
                <Mail size={16} className="input-icon" aria-hidden />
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
                <Lock size={16} className="input-icon" aria-hidden />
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
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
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
                <KeyRound size={16} className="input-icon" aria-hidden />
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
                <Mail size={16} className="input-icon" aria-hidden />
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
                <KeyRound size={16} className="input-icon" aria-hidden />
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
                <Lock size={16} className="input-icon" aria-hidden />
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
                <Building2 size={16} className="input-icon" aria-hidden />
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
    </div>
  );
}
