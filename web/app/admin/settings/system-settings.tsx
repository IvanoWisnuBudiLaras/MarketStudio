"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, formatUserError } from "../../client";

type SystemInfo = { registration_mode: string; public_ai: string; admin_mfa: string };
const LABELS = {
  maintenance: "Mode pemeliharaan (baca saja)",
  registration: "Registrasi sesuai kebijakan server",
  private_ai: "AI privat sesuai kebijakan server",
  spreadsheet: "Spreadsheet Studio",
  creative: "Creative Studio",
  intelligence: "Intelligence Studio",
};
type SettingKey = keyof typeof LABELS;

export default function SystemSettings() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<Record<SettingKey, boolean> | null>(null);
  const [key, setKey] = useState<SettingKey>("maintenance");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api<{ item: SystemInfo }>("admin/system"), api<{ item: Record<SettingKey, boolean> }>("admin/settings")])
      .then(([info, result]) => {
        if (active) { setSystem(info.item); setSettings(result.item); }
      })
      .catch((failure) => { if (active) setError(formatUserError(failure)); });
    return () => { active = false; };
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
      setNotice("Perubahan pengaturan dicatat.");
      form.reset();
      const response = await api<{ item: SystemInfo }>("admin/system");
      setSystem(response.item);
    } catch (failure) {
      setError(formatUserError(failure));
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto grid max-w-5xl gap-3 p-4">
    <h1>Pengaturan Sistem</h1>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!system || !settings ? (!error && <p role="status">Memuat pengaturan…</p>) : <>
      <dl className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-md border p-3"><dt>Registrasi efektif</dt><dd>{system.registration_mode}</dd></div>
        <div className="rounded-md border p-3"><dt>AI publik</dt><dd>{system.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}</dd></div>
        <div className="rounded-md border p-3"><dt>Authenticator Super Admin</dt><dd>{system.admin_mfa === "configured" ? "Dikonfigurasi" : "Not configured"}</dd></div>
      </dl>
      <p className="text-sm">Kebijakan deployment menentukan apakah registrasi atau AI privat dapat diaktifkan.</p>
      <form onSubmit={save} className="grid gap-3">
        <label>Pengaturan<select value={key} disabled={busy} onChange={(event) => setKey(event.target.value as SettingKey)}>
          {Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <p>Nilai tersimpan: {settings[key] ? "Aktif" : "Nonaktif"}.</p>
        <fieldset key={key} className="grid gap-3" disabled={busy || system.admin_mfa !== "configured"}>
          <label>Nilai baru<select name="enabled" defaultValue={String(settings[key])}><option value="true">Aktif</option><option value="false">Nonaktif</option></select></label>
          <label>Alasan<textarea name="reason" required maxLength={300} /></label>
          <label><input name="confirmed" type="checkbox" required /> Konfirmasi perubahan</label>
          <button type="submit">Simpan pengaturan</button>
        </fieldset>
      </form>
    </>}
  </main>;
}
