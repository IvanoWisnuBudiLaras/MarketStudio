"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "../client";

export default function InvitationForm() {
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await api("auth/accept-demo", "", { token: data.get("code"), new_password: data.get("password") });
      form.reset();
      setComplete(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Undangan belum dapat diterima. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  if (complete) return <p role="status">Kata sandi ditetapkan. <Link href="/login">Masuk dengan email akun demo Anda</Link>.</p>;
  return <form onSubmit={submit} className="grid gap-3">
    <label>Kode undangan<input name="code" required maxLength={100} autoComplete="off" spellCheck={false} /></label>
    <label>Kata sandi baru<input name="password" type="password" required autoComplete="new-password" /></label>
    <button type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Tetapkan kata sandi"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
