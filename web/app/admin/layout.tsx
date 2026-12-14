"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  Building2,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { Users } from "lucide-react";
import { api } from "../client";
import { BrandLogo } from "../brand-logo";
import { NotificationCenter } from "../notifications/NotificationCenter";
import type { AppNotificationItem } from "../notifications/notification-store";
import { useTheme } from "../theme";

interface AdminNavGroup {
  label: string;
  items: Array<{ href: string; label: string; icon: typeof LayoutDashboard }>;
}

const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    label: "Pemantauan",
    items: [
      { href: "/admin", label: "Ringkasan Sistem", icon: LayoutDashboard },
      { href: "/admin/system", label: "Monitoring Teknis", icon: Activity },
    ],
  },
  {
    label: "Pengelolaan",
    items: [
      { href: "/admin/users", label: "Pengguna", icon: Users },
      { href: "/admin/workspaces", label: "Usaha", icon: Building2 },
      { href: "/admin/permissions", label: "Hak Akses", icon: ShieldCheck },
    ],
  },
  {
    label: "Konfigurasi",
    items: [
      { href: "/admin/settings", label: "Layanan AI & Pengaturan", icon: Settings },
      { href: "/admin/ai-security", label: "Keamanan AI", icon: ShieldAlert },
      { href: "/admin/logs", label: "Aktivitas & Audit", icon: FileText },
    ],
  },
];

function getPageTitle(pathname: string): string {
  for (const grp of ADMIN_NAV_GROUPS) {
    const found = grp.items.find((i) => i.href === pathname);
    if (found) return found.label;
  }
  return "Konsol Superadmin";
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { resolvedMode, setMode } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [adminNotes, setAdminNotes] = useState<AppNotificationItem[]>([]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  useEffect(() => {
    let active = true;
    api<{ item: { public_ai?: string; worker_monitoring?: string; provider_monitoring?: string } }>("admin/system")
      .then((res) => {
        if (!active) return;
        const next: AppNotificationItem[] = [];
        if (res.item.provider_monitoring === "not_configured") {
          next.push({
            id: "admin-provider-mon",
            category: "sistem",
            severity: "info",
            title: "Pemantauan provider belum aktif",
            body: "Status kesehatan otomatis provider AI eksternal belum dikonfigurasi pada deployment ini.",
          });
        }
        setAdminNotes(next);
      })
      .catch(() => {
        // Admin endpoints require authenticated superadmin session
      });
    return () => {
      active = false;
    };
  }, []);

  async function logout() {
    try {
      await api("auth/logout", "", {});
      window.location.replace("/login");
    } catch {
      setLogoutError("Gagal keluar. Coba lagi.");
    }
  }

  const pageTitle = getPageTitle(pathname);

  return (
    <div className="ms-admin-shell">
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      <aside className={`sidebar${mobileOpen ? " open" : ""}`} aria-label="Navigasi administrasi">
        <div className="sidebar-header justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo size={32} variant="dark" />
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight truncate text-white">MarketStudio</div>
              <span className="inline-block text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-white/90">
                Superadmin
              </span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn lg:!hidden !text-white/80 hover:!text-white !bg-transparent !border-0"
            aria-label="Tutup menu administrasi"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Menu Konsol Superadmin">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div key={group.label} className="ms-nav-group">
              <div className="ms-nav-label">{group.label}</div>
              {group.items.map(({ href, label, icon: Icon }) => {
                const active = pathname === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className="ms-nav-link"
                    onClick={() => setMobileOpen(false)}
                  >
                    <Icon size={17} aria-hidden />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <div className="ms-admin-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              aria-label="Buka menu administrasi"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={18} aria-hidden />
            </button>
            <span className="text-sm font-bold text-[var(--text-primary)] truncate">
              {pageTitle}
            </span>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="icon-btn"
              aria-label={mounted && resolvedMode === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap"}
              title={mounted && resolvedMode === "dark" ? "Mode Terang" : "Mode Gelap"}
              onClick={() => setMode(resolvedMode === "dark" ? "light" : "dark")}
            >
              {mounted && resolvedMode === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
            </button>

            <NotificationCenter
              items={adminNotes}
              scopeKey="admin:console"
              label="Notifikasi Administrasi"
            />

            <div className="flex items-center gap-2 pl-2 border-l border-[var(--border)]">
              <span className="hidden sm:inline-flex status-pill info">Superadmin</span>
              <button
                type="button"
                className="btn-secondary !min-h-[36px] !px-3 text-xs"
                onClick={logout}
              >
                <LogOut size={14} aria-hidden />
                <span>Keluar</span>
              </button>
            </div>
          </div>
        </header>

        {logoutError && (
          <div className="px-6 pt-3">
            <p role="alert" className="auth-alert error text-xs m-0">{logoutError}</p>
          </div>
        )}

        <div className="ms-admin-content">{children}</div>
      </div>
    </div>
  );
}
