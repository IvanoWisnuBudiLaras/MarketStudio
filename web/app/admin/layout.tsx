"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api } from "../client";

const navigation = [
  ["/admin", "Overview"],
  ["/admin/users", "Pengguna"],
  ["/admin/workspaces", "Tenant"],
  ["/admin/system", "Kesehatan"],
  ["/admin/ai-security", "Keamanan AI"],
  ["/admin/logs", "Log Center"],
  ["/admin/settings", "Pengaturan Sistem"],
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [logoutError, setLogoutError] = useState("");

  async function logout() {
    try {
      await api("auth/logout", "", {});
      window.location.replace("/login");
    } catch {
      setLogoutError("Gagal keluar. Coba lagi.");
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text-primary)] md:grid md:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="border-b border-[var(--border)] p-4 md:border-b-0 md:border-r">
        <h1 className="text-lg">MarketStudio Administration</h1>
        <nav aria-label="Navigasi administrasi" className="mt-3 flex flex-wrap gap-2 md:grid">
          {navigation.map(([href, label]) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={pathname === href ? "font-semibold underline" : undefined}>{label}</Link>
          ))}
        </nav>
        <button type="button" className="btn-secondary mt-4" onClick={logout}>Keluar</button>
        {logoutError && <p role="alert">{logoutError}</p>}
      </aside>
      {children}
    </div>
  );
}
