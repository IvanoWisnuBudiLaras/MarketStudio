"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  Activity,
  Bot,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Info,
  KeyRound,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { api, formatUserError } from "../../client";
import { useToast } from "../../notifications/notification-store";

type SystemInfo = { registration_mode: string; public_ai: string; admin_mfa: string };

type AiServiceConfig = {
  service: "message" | "generative" | "chat_fallback";
  provider: "openai_compatible" | "gemini" | "openrouter" | "custom" | "gemini_native" | "anthropic";
  base_url: string;
  model: string;
  has_api_key: boolean;
  credential_error?: string | null;
  api_key_masked: string;
  timeout_seconds: number;
  enabled: boolean;
  configured: boolean;
  source: "database" | "env" | "unconfigured";
  updated_at: string | null;
};

type AiConfigsResponse = {
  message: AiServiceConfig;
  generative: AiServiceConfig;
  chat_fallback: AiServiceConfig;
};

type CapabilityRow = {
  capability: string;
  service: "message" | "generative" | "chat_fallback";
  modality: "text" | "image" | "vision";
  supported: boolean;
  model: string;
};

type ProbeResult = {
  reachable: boolean;
  message: string;
  capability_status?: Record<string, { configured: boolean; enabled: boolean; model_available: boolean | null }>;
};

const CAPABILITY_LABELS: Record<string, string> = {
  chat: "Chat asisten",
  caption: "Caption konten",
  review: "Review bisnis AI",
  poster: "Poster & gambar",
  vision: "Analisis gambar",
};

const SERVICE_LABELS: Record<CapabilityRow["service"], string> = {
  message: "Layanan pesan",
  generative: "Layanan gambar",
  chat_fallback: "Layanan chat cadangan",
};

const MODALITY_LABELS: Record<CapabilityRow["modality"], string> = {
  text: "Teks",
  image: "Pembuatan gambar",
  vision: "Pemahaman foto",
};

const LABELS = {
  maintenance: "Mode pemeliharaan (baca saja)",
  registration: "Registrasi sesuai kebijakan server",
  private_ai: "AI privat sesuai kebijakan server",
  spreadsheet: "Spreadsheet",
  creative: "Desain & Promosi",
  intelligence: "Asisten AI",
};
type SettingKey = keyof typeof LABELS;

function AiConfigCard({
  title,
  subtitle,
  service,
  config,
  icon,
  onSaved,
}: {
  title: string;
  subtitle: string;
  service: "message" | "generative" | "chat_fallback";
  config: AiServiceConfig;
  icon: "message" | "generative";
  onSaved: (next: AiServiceConfig) => void;
}) {
  const { pushToast } = useToast();
  const [provider, setProvider] = useState(config.provider);
  const [baseUrl, setBaseUrl] = useState(config.base_url);
  const [model, setModel] = useState(config.model);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [timeoutSeconds, setTimeoutSeconds] = useState(String(config.timeout_seconds));
  const [enabled, setEnabled] = useState(config.enabled);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [testResult, setTestResult] = useState<{ reachable: boolean; message: string } | null>(null);

  useEffect(() => {
    setProvider(config.provider);
    setBaseUrl(config.base_url);
    setModel(config.model);
    setTimeoutSeconds(String(config.timeout_seconds));
    setEnabled(config.enabled);
  }, [config]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving || !reason.trim() || !confirmed) return;
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      const res = await api<{ item: AiServiceConfig }>(
        "admin/ai-config",
        "",
        {
          service,
          provider,
          base_url: baseUrl.trim(),
          model: model.trim(),
          api_key: apiKey.trim(),
          clear_api_key: clearApiKey,
          timeout_seconds: Number(timeoutSeconds || 30),
          enabled,
          reason: reason.trim(),
          confirmed,
        },
        undefined,
        "PUT",
      );
      setApiKey("");
      setClearApiKey(false);
      setReason("");
      setConfirmed(false);
      onSaved(res.item);
      setMsg("Konfigurasi provider berhasil disimpan.");
      pushToast(`Konfigurasi ${title} disimpan.`, "success");
    } catch (failure) {
      setErr(formatUserError(failure, "Gagal menyimpan konfigurasi AI."));
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    setErr("");
    try {
      const res = await api<{ item: { reachable: boolean; message: string } }>(
        "admin/ai-config/test",
        "",
        { service },
      );
      setTestResult(res.item);
      pushToast(
        res.item.reachable ? `Endpoint ${title} merespons.` : `Uji koneksi ${title} gagal.`,
        res.item.reachable ? "info" : "warning",
      );
    } catch (failure) {
      setErr(formatUserError(failure, "Gagal menguji koneksi provider AI."));
    } finally {
      setTesting(false);
    }
  }

  const statusText = !config.enabled
    ? "Nonaktif"
    : config.configured
      ? config.source === "database"
        ? "Aktif · Database"
        : "Aktif · Env"
      : "Belum Dikonfigurasi";

  const statusClass = !config.enabled
    ? "status-pill warn"
    : config.configured
      ? "status-pill ok"
      : "status-pill neutral";

  return (
    <section className="ms-sheet p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
            {icon === "message" ? <Bot size={18} aria-hidden /> : <ImageIcon size={18} aria-hidden />}
          </span>
          <div className="min-w-0">
            <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">{title}</h2>
            <p className="m-0 text-xs text-[var(--text-muted)]">{subtitle}</p>
          </div>
        </div>
        <span className={`${statusClass} shrink-0`}>{statusText}</span>
      </div>

      {config.credential_error && <p role="alert" className="m-0 text-xs text-[var(--danger-text)]">{config.credential_error}</p>}
      <form onSubmit={handleSave} className="grid gap-3">
        <label className="text-xs font-medium">
          Jenis Provider
          <select value={provider} onChange={(e) => setProvider(e.target.value as AiServiceConfig["provider"])}>
            <option value="openai_compatible">OpenAI-compatible</option>
            <option value="gemini">Google Gemini (OpenAI API)</option>
            <option value="gemini_native">Google Gemini Native</option>
            {service !== "generative" && <option value="anthropic">Anthropic Native</option>}
            <option value="openrouter">OpenRouter</option>
            <option value="custom">Kustom</option>
          </select>
        </label>

        <label className="text-xs font-medium">
          Base URL Endpoint
          <input
            type="url"
            placeholder="https://api.openai.com/v1"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </label>

        <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] grid gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <KeyRound size={12} aria-hidden /> Kredensial &amp; Uji Token
            </span>
            <span className={`status-pill ${config.has_api_key ? "ok" : "neutral"}`}>
              {config.has_api_key ? "Token tersimpan (tersembunyi)" : "Token kosong"}
            </span>
          </div>

          <label className="text-xs font-medium">
            API Key / Token
            <div className="input-wrap mt-1">
              <input
                type={showKey ? "text" : "password"}
                placeholder={config.has_api_key ? "Kosongkan bila tidak ingin mengganti token tersimpan" : "Masukkan API key provider"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="new-password"
              />
              <button
                type="button"
                className="visibility-toggle"
                aria-label={showKey ? "Sembunyikan API key" : "Lihat API key"}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          {config.has_api_key && (
            <label className="!flex !items-center gap-2 text-xs text-[var(--text-muted)] cursor-pointer">
              <input
                type="checkbox"
                className="!w-4 !h-4 !min-h-0"
                checked={clearApiKey}
                onChange={(e) => setClearApiKey(e.target.checked)}
              />
              <span>Hapus API key tersimpan</span>
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="text-xs font-medium sm:col-span-2">
            Model ID Aktif
            <input
              type="text"
              placeholder="ID model dari provider"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium">
            Batas Waktu (detik)
            <input
              type="number"
              min={5}
              max={120}
              step={1}
              value={timeoutSeconds}
              onChange={(e) => setTimeoutSeconds(e.target.value)}
            />
          </label>
        </div>

        <label className="!flex !items-center gap-2 text-xs font-medium cursor-pointer">
          <input
            type="checkbox"
            className="!w-4 !h-4 !min-h-0"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>Aktifkan layanan ini</span>
        </label>

        <label className="text-xs font-medium">
          Alasan perubahan konfigurasi
          <input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="!flex !items-center gap-2 text-xs font-medium">
          <input type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}
            className="!w-4 !h-4 !min-h-0" />
          Konfirmasi perubahan konfigurasi
        </label>

        {err && <p role="alert" className="text-xs text-[var(--danger-text)] m-0">{err}</p>}
        {msg && <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">{msg}</p>}
        {testResult && (
          <p
            role="status"
            className={`text-xs font-medium m-0 ${testResult.reachable ? "text-[var(--text-muted)]" : "text-[var(--danger-text)]"}`}
          >
            {testResult.reachable ? "Hasil uji endpoint:" : "Uji gagal:"} {testResult.message}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className="btn-primary text-xs" disabled={saving || !reason.trim() || !confirmed}>
            <Save size={14} aria-hidden />
            <span>{saving ? "Menyimpan…" : "Simpan Konfigurasi"}</span>
          </button>
          <button type="button" className="btn-secondary text-xs" disabled={testing} onClick={handleTest}>
            <Activity size={14} aria-hidden />
            <span>{testing ? "Menguji…" : "Uji Endpoint dan Daftar Model"}</span>
          </button>
        </div>
      </form>
    </section>
  );
}

type QuotaOperation = "chat" | "image";
type QuotaOverride = { principal: string; operation: QuotaOperation; daily_limit: number };
type QuotaSettings = { defaults: Record<QuotaOperation, number>; overrides: QuotaOverride[] };

function AiQuotaPanel() {
  const [settings, setSettings] = useState<QuotaSettings>();
  const [principal, setPrincipal] = useState("");
  const [operation, setOperation] = useState<QuotaOperation>("image");
  const [limit, setLimit] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<{ item: QuotaSettings }>("admin/ai-quota", "", undefined, undefined, "GET", { signal: controller.signal })
      .then(({ item }) => setSettings(item))
      .catch((failure) => {
        if (!controller.signal.aborted) setError(formatUserError(failure, "Gagal memuat kuota."));
      });
    return () => controller.abort();
  }, []);

  const existing = settings?.overrides.find((entry) => entry.principal === principal.trim() && entry.operation === operation);
  async function saveQuota(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !principal.trim() || !reason.trim() || !confirmed) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { item } = await api<{ item: Omit<QuotaOverride, "daily_limit"> & { daily_limit: number | null } }>(
        "admin/ai-quota", "", {
          principal: principal.trim(), operation, daily_limit: limit ? Number(limit) : null,
          reason: reason.trim(), confirmed,
        }, undefined, "PUT",
      );
      setSettings((current) => {
        if (!current) return current;
        const overrides = current.overrides.filter((entry) => entry.principal !== item.principal || entry.operation !== item.operation);
        if (item.daily_limit !== null) overrides.push({ ...item, daily_limit: item.daily_limit });
        return { ...current, overrides };
      });
      setReason("");
      setConfirmed(false);
      setNotice("Kuota harian tersimpan.");
    } catch (failure) {
      setError(formatUserError(failure, "Gagal menyimpan kuota. Periksa sesi administrator."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ai-quota-heading" className="ms-sheet p-5 grid gap-3">
      <h2 id="ai-quota-heading" className="m-0 text-sm font-bold">Kuota harian AI</h2>
      {settings && (
        <form onSubmit={saveQuota} className="grid gap-3 sm:grid-cols-2">
          <label>ID pengguna<input required maxLength={200} value={principal} onChange={(event) => { setPrincipal(event.target.value); setLimit(""); setConfirmed(false); }} /></label>
          <label>Jenis kuota<select value={operation} onChange={(event) => { setOperation(event.target.value as QuotaOperation); setLimit(""); setConfirmed(false); }}>
            <option value="image">Poster</option><option value="chat">Pesan AI</option>
          </select></label>
          <label>Batas harian khusus<input type="number" min={1} max={100000} value={limit}
            placeholder={String(existing?.daily_limit ?? settings.defaults[operation])} onChange={(event) => setLimit(event.target.value)} /></label>
          <label>Alasan perubahan kuota<input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <p className="m-0 text-xs text-[var(--text-muted)] sm:col-span-2">
            Batas saat ini {existing?.daily_limit ?? settings.defaults[operation]} per hari. Kosongkan batas khusus untuk kembali ke bawaan.
          </p>
          <label className="!flex items-center gap-2">
            <input type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}
              className="!w-4 !h-4 !min-h-0" />
            Konfirmasi perubahan kuota
          </label>
          <button type="submit" className="btn-secondary justify-self-start" disabled={busy || !confirmed || !reason.trim() || !principal.trim()}>
            {busy ? "Menyimpan…" : "Simpan kuota"}
          </button>
        </form>
      )}
      {notice && <p role="status" className="m-0">{notice}</p>}
      {error && <p role="alert" className="m-0 text-[var(--danger-text)]">{error}</p>}
    </section>
  );
}

function CapabilityPanel() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<CapabilityRow[] | null>(null);
  const [probe, setProbe] = useState<Record<string, ProbeResult | "loading">>({});
  const [draft, setDraft] = useState<Record<string, { model: string; reason: string; confirmed: boolean }>>({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    let active = true;
    api<{ item: CapabilityRow[] }>("admin/ai-capabilities")
      .then((res) => active && setRows(res.item))
      .catch((failure) => active && setErr(formatUserError(failure, "Gagal memuat kemampuan AI.")));
    return () => { active = false; };
  }, []);

  async function probeService(service: string) {
    setProbe((prev) => ({ ...prev, [service]: "loading" }));
    try {
      const res = await api<{ item: ProbeResult }>("admin/ai-config/test", "", { service });
      setProbe((prev) => ({ ...prev, [service]: res.item }));
    } catch (failure) {
      setProbe((prev) => ({ ...prev, [service]: { reachable: false, message: formatUserError(failure, "Gagal menguji koneksi.") } }));
    }
  }

  useEffect(() => {
    if (rows) {
      void probeService("message");
      void probeService("generative");
    }
  }, [rows]);

  async function saveOverride(row: CapabilityRow) {
    const entry = draft[row.capability] ?? { model: row.model, reason: "", confirmed: false };
    if (busy) return;
    setBusy(row.capability);
    setErr("");
    try {
      const res = await api<{ item: CapabilityRow }>("admin/ai-capabilities", "", {
        capability: row.capability,
        model: entry.model.trim(),
        reason: entry.reason.trim(),
        confirmed: entry.confirmed,
      }, undefined, "PUT");
      setRows((current) => current?.map((item) => item.capability === res.item.capability ? res.item : item) ?? null);
      setDraft((prev) => ({ ...prev, [row.capability]: { model: "", reason: "", confirmed: false } }));
      pushToast(`Model ${CAPABILITY_LABELS[row.capability] ?? row.capability} disimpan.`, "success");
    } catch (failure) {
      setErr(formatUserError(failure, "Gagal menyimpan model kemampuan AI."));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="ms-sheet p-5 grid gap-3">
      <div className="flex items-center gap-2">
        <Bot size={16} className="text-[var(--primary)]" aria-hidden />
        <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Kemampuan AI &amp; Model</h2>
      </div>
      <p className="text-xs text-[var(--text-muted)] m-0">
        Satu model boleh diganti per kemampuan. Uji endpoint memeriksa apakah model aktif untuk tiap kemampuan tercantum di daftar provider. Inferensi belum diuji.
      </p>
      {err && <p role="alert" className="text-xs text-[var(--danger-text)] m-0">{err}</p>}
      {!rows ? (
        <p role="status" className="text-xs text-[var(--text-muted)] m-0">Memuat kemampuan…</p>
      ) : (
        <ul className="grid gap-3 list-none p-0 m-0">
          {rows.map((row) => {
            const entry = draft[row.capability] ?? { model: "", reason: "", confirmed: false };
            const status = row.supported ? probe[row.service] : undefined;
            const modelStatus = status && status !== "loading" && status.reachable
              ? status.capability_status?.[row.capability] : undefined;
            return (
              <li key={row.capability} className="p-3 rounded-xl border border-[var(--border)] grid gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    {CAPABILITY_LABELS[row.capability] ?? row.capability}
                    <span className="ml-2 font-normal text-[var(--text-muted)]">{SERVICE_LABELS[row.service]} · {MODALITY_LABELS[row.modality]}</span>
                  </span>
                  <span className={`status-pill ${status === "loading" || status?.reachable ? "neutral" : "warn"}`}>
                    {status === "loading" ? "Menguji…" : status?.reachable ? "Endpoint merespons" : status ? "Tidak terhubung" : "Belum diuji"}
                  </span>
                </div>
                {status && status !== "loading" && (
                  <p className="text-[11px] text-[var(--text-muted)] m-0">
                    {modelStatus
                      ? !modelStatus.enabled ? "Layanan kemampuan dinonaktifkan."
                        : !modelStatus.configured ? "Model kemampuan belum diatur."
                        : modelStatus.model_available === true ? "Model aktif tercantum. Inferensi belum diuji."
                        : modelStatus.model_available === false ? "Model aktif tidak tercantum. Inferensi belum diuji."
                        : "Daftar model aktif belum terverifikasi. Inferensi belum diuji."
                      : status.message}
                  </p>
                )}
                {!row.supported ? (
                  <p className="text-[11px] text-[var(--text-muted)] m-0">Belum didukung. Model tidak dapat diset.</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <label className="text-xs font-medium">
                      {row.capability === "vision" ? "Model vision (wajib diisi untuk analisis foto)" : "Model (kosongkan untuk bawaan)"}
                      <input
                        type="text"
                        placeholder={row.model || (row.capability === "vision" ? "ID model yang mendukung foto" : "model bawaan provider")}
                        value={entry.model}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [row.capability]: { ...entry, model: e.target.value } }))}
                      />
                    </label>
                    <label className="text-xs font-medium">
                      Alasan audit
                      <input
                        type="text"
                        maxLength={300}
                        value={entry.reason}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [row.capability]: { ...entry, reason: e.target.value } }))}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn-secondary text-xs"
                      disabled={busy === row.capability || !entry.reason.trim() || !entry.confirmed}
                      onClick={() => saveOverride(row)}
                    >
                      {busy === row.capability ? "Menyimpan…" : "Simpan model"}
                    </button>
                    <label className="!flex !items-center gap-2 text-xs sm:col-span-3">
                      <input
                        type="checkbox"
                        className="!w-4 !h-4 !min-h-0"
                        checked={entry.confirmed}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [row.capability]: { ...entry, confirmed: e.target.checked } }))}
                      />
                      <span>Konfirmasi perubahan model</span>
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function SystemSettings() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"providers" | "runtime" | "help">("providers");
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<Record<SettingKey, boolean> | null>(null);
  const [aiConfigs, setAiConfigs] = useState<AiConfigsResponse | null>(null);
  const [key, setKey] = useState<SettingKey>("maintenance");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ item: SystemInfo }>("admin/system"),
      api<{ item: Record<SettingKey, boolean> }>("admin/settings"),
      api<{ item: AiConfigsResponse }>("admin/ai-config"),
    ])
      .then(([info, result, aiRes]) => {
        if (active) {
          setSystem(info.item);
          setSettings(result.item);
          setAiConfigs(aiRes.item);
        }
      })
      .catch((failure) => {
        if (active) setError(formatUserError(failure));
      });
    return () => {
      active = false;
    };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const enabled = fields.get("enabled") === "true";
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("admin/settings", "", { key, enabled, reason: fields.get("reason"), confirmed: fields.has("confirmed") }, undefined, "PUT");
      setSettings({ ...settings, [key]: enabled });
      setNotice("Perubahan pengaturan runtime dicatat.");
      pushToast("Pengaturan runtime diperbarui.", "success");
      form.reset();
      const response = await api<{ item: SystemInfo }>("admin/system");
      setSystem(response.item);
    } catch (failure) {
      setError(formatUserError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Layanan AI &amp; Pengaturan Sistem</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Kelola kredensial provider AI, uji konektivitas endpoint, dan flag fitur runtime platform.
              </p>
            </div>
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="tablist" aria-label="Kategori pengaturan sistem">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "providers"}
                className={`ms-tab${tab === "providers" ? " active" : ""}`}
                onClick={() => setTab("providers")}
              >
                Provider &amp; Model AI
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "runtime"}
                className={`ms-tab${tab === "runtime" ? " active" : ""}`}
                onClick={() => setTab("runtime")}
              >
                Pengaturan Runtime
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "help"}
                className={`ms-tab${tab === "help" ? " active" : ""}`}
                onClick={() => setTab("help")}
              >
                Bantuan Admin
              </button>
            </div>
          </div>
        </div>
      </header>

      {error && <p role="alert" className="auth-alert error m-0">{error}</p>}
      {notice && <p role="status" className="auth-alert success m-0">{notice}</p>}

      {!system || !settings || !aiConfigs ? (
        !error && (
          <div className="grid gap-4 sm:grid-cols-2" aria-busy="true">
            <p role="status" className="sr-only">Memuat pengaturan…</p>
            <div className="skeleton h-48 w-full rounded-xl" />
            <div className="skeleton h-48 w-full rounded-xl" />
          </div>
        )
      ) : (
        <>
          {tab === "providers" && (
            <div className="grid gap-4">
              <div className="p-3.5 rounded-xl bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)] flex items-start gap-2">
                <Info size={16} className="shrink-0 mt-0.5" aria-hidden />
                <span>
                  Atur provider utama chat, cadangan chat, dan gambar secara terpisah. Uji endpoint memeriksa koneksi dan daftar model.
                  Uji inferensi melalui studio yang memakai kemampuan tersebut.
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                <AiConfigCard
                  title="Layanan AI Message (Chat & Analisis)"
                  subtitle="Asisten AI & AI Business Review"
                  service="message"
                  icon="message"
                  config={aiConfigs.message}
                  onSaved={(next) => setAiConfigs((prev) => (prev ? { ...prev, message: next } : prev))}
                />
                <AiConfigCard
                  title="Layanan AI Generatif (Gambar)"
                  subtitle="Desain & Promosi"
                  service="generative"
                  icon="generative"
                  config={aiConfigs.generative}
                  onSaved={(next) => setAiConfigs((prev) => (prev ? { ...prev, generative: next } : prev))}
                />
                {aiConfigs.chat_fallback && <AiConfigCard
                  title="Provider Cadangan Chat"
                  subtitle="Dipakai jika provider utama mengalami kegagalan yang dapat dicoba ulang"
                  service="chat_fallback"
                  icon="message"
                  config={aiConfigs.chat_fallback}
                  onSaved={(next) => setAiConfigs((prev) => (prev ? { ...prev, chat_fallback: next } : prev))}
                />}
              </div>

              <CapabilityPanel />
              <AiQuotaPanel />
            </div>
          )}

          {tab === "runtime" && (
            <div className="grid gap-4">
              <dl className="grid gap-4 sm:grid-cols-3 m-0 items-stretch">
                <div className="kpi-card">
                  <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Registrasi Efektif</dt>
                  <dd className="text-sm font-bold text-[var(--text-primary)] mt-1">{system.registration_mode}</dd>
                </div>
                <div className="kpi-card">
                  <dt className="kpi-label-row text-xs text-[var(--text-muted)]">AI Publik</dt>
                  <dd className="text-sm font-bold text-[var(--text-primary)] mt-1">
                    {system.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}
                  </dd>
                </div>
                <div className="kpi-card">
                  <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Authenticator Super Admin</dt>
                  <dd className="mt-1">
                    <span className={`status-pill ${system.admin_mfa === "configured" ? "ok" : "warn"}`}>
                      {system.admin_mfa === "configured" ? "Dikonfigurasi" : "Belum dikonfigurasi"}
                    </span>
                  </dd>
                </div>
              </dl>

              <section className="ms-sheet p-5 grid gap-3">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={16} className="text-[var(--primary)]" aria-hidden />
                  <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Pengaturan Fitur Runtime</h2>
                </div>
                <p className="text-xs text-[var(--text-muted)] m-0">
                  Kebijakan deployment menentukan apakah registrasi atau AI privat dapat diaktifkan. Perubahan memerlukan alasan audit.
                </p>
                <form onSubmit={save} className="grid gap-3 max-w-xl">
                  <label className="text-xs font-medium">
                    Pengaturan
                    <select value={key} disabled={busy} onChange={(event) => setKey(event.target.value as SettingKey)}>
                      {Object.entries(LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-xs text-[var(--text-secondary)] m-0">
                    Nilai tersimpan saat ini: <strong>{settings[key] ? "Aktif" : "Nonaktif"}</strong>.
                  </p>
                  <fieldset key={key} className="grid gap-3 border-0 p-0 m-0" disabled={busy || system.admin_mfa !== "configured"}>
                    <label className="text-xs font-medium">
                      Nilai baru
                      <select name="enabled" defaultValue={String(settings[key])}>
                        <option value="true">Aktif</option>
                        <option value="false">Nonaktif</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium">
                      Alasan Audit Perubahan
                      <textarea name="reason" required maxLength={300} placeholder="Jelaskan alasan perubahan konfigurasi..." />
                    </label>
                    <label className="!flex !items-center gap-2 text-xs">
                      <input name="confirmed" type="checkbox" required className="!w-4 !h-4 !min-h-0" />
                      <span>Konfirmasi perubahan sistem</span>
                    </label>
                    <button type="submit" className="btn-primary text-xs w-fit">
                      Simpan pengaturan
                    </button>
                  </fieldset>
                </form>
              </section>
            </div>
          )}

          {tab === "help" && (
            <section className="ms-sheet p-5 grid gap-3">
              <h2 className="m-0 text-base font-bold">Panduan Operasional Superadmin</h2>
              <div className="grid gap-2.5 text-xs text-[var(--text-secondary)] max-w-2xl leading-relaxed">
                <p className="m-0">
                  <strong>1. Token &amp; Keamanan AI:</strong> API key provider tidak pernah ditampilkan penuh dalam daftar maupun ringkasan. Uji Validitas Token &amp; Koneksi memverifikasi keterjangkauan endpoint tanpa memodifikasi izin pengguna.
                </p>
                <p className="m-0">
                  <strong>2. Hak Akses Pengguna:</strong> Setiap pengguna baru mengikuti hak akses bawaan yang aman. Perubahan individual ataupun massal melalui Manajer Hak Akses selalu mewajibkan alasan audit dan tercatat permanen pada Log Audit.
                </p>
                <p className="m-0">
                  <strong>3. Kebijakan Deployment Publik:</strong> Fitur AI pada deployment publik hanya aktif apabila variabel kebijakan backend dan hak akses pengguna sama-sama mengizinkan.
                </p>
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
