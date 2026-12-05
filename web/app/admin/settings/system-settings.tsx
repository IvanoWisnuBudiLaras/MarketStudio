"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "../../client";

type Settings = { registration_mode: string; public_ai: string; admin_mfa: string };

export default function SystemSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ item: Settings }>("admin/system").then((response) => { if (active) setSettings(response.item); }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Pengaturan sistem tidak tersedia.");
    });
    return () => { active = false; };
  }, []);
  const registration = settings?.registration_mode === "closed" ? "Tertutup" : settings?.registration_mode === "trial" ? "Trial" : settings?.registration_mode === "open" ? "Terbuka" : "Tidak diketahui";
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Pengaturan Sistem</h1></header>{error && <p role="alert">{error}</p>}{settings ? <><dl className="grid gap-2 sm:grid-cols-2"><div className="rounded-md border p-3"><dt>Registrasi</dt><dd>{registration}</dd></div><div className="rounded-md border p-3"><dt>AI publik</dt><dd>{settings.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}</dd></div><div className="rounded-md border p-3"><dt>Authenticator Super Admin</dt><dd>{settings.admin_mfa === "configured" ? "Dikonfigurasi" : "Not configured"}</dd></div></dl><p className="text-sm">Pengaturan ini dibaca dari konfigurasi server dan tidak dapat diubah melalui halaman ini.</p></> : !error && <p role="status">Memuat pengaturan…</p>}</main>;
}
