"use client";

import type { AiPreferences } from "./intelligence-chat-sse";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Boxes,
  Building2,
  Calculator,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Coins,
  FileSpreadsheet,
  Globe,
  HelpCircle,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Share2,
  Sheet,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  Sun,
  TrendingUp,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  formatUserError,
  retryTransient,
  type AIReviewItem,
  type DailyReport,
  type InventoryBatch,
  type Offering,
  type RangeReport,
  type Workspace,
  type WorkspaceProfile,
} from "./client";
import { Panel } from "./panel";
import { AuthOnboardingModal } from "./auth-onboarding";
import {
  ActionForm,
  type BusinessSubmenu,
  KeuanganSubmenuView,
  PembelianSubmenuView,
  PenjualanSubmenuView,
  PersediaanFefoSubmenuView,
  ProdukSubmenuView,
  RingkasanBentoView,
  idr,
} from "./business-submenus";
import {
  CreativeStudioView,
  IntelligenceStudioView,
  PengaturanView,
  type StudioId,
} from "./other-studios";
import { BantuanGlossaryDrawer, GLOSSARY, trapTabKey, type GlossaryKey } from "./glossary";
import { useTheme } from "./theme";

const Worksheet = dynamic(() => import("./worksheet/editor"), {
  ssr: false,
  loading: () => <p role="status">Memuat editor…</p>,
});

type SessionState = { token: string; actor_id: string; full_name?: string };

const BUSINESS_SUBMENUS: { id: BusinessSubmenu; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "ringkasan", label: "Ringkasan", icon: LayoutDashboard },
  { id: "produk", label: "Produk & Jasa", icon: Package },
  { id: "pembelian", label: "Pembelian", icon: ShoppingCart },
  { id: "penjualan", label: "Penjualan", icon: ShoppingBag },
  { id: "persediaan", label: "Persediaan", icon: Boxes },
  { id: "keuangan", label: "Keuangan", icon: Coins },
  { id: "simulasi", label: "Simulasi Harga & BEP", icon: Calculator },
  { id: "benchmark", label: "Benchmark Harga", icon: TrendingUp },
];

const CREATIVE_SUBMENUS: { id: "aset" | "draft"; label: string; icon: typeof Palette }[] = [
  { id: "aset", label: "Aset Visual", icon: Palette },
  { id: "draft", label: "Draft Poster & Copy", icon: Sparkles },
];

export default function Studio({
  destination,
  aiEnabled = true,
  devAuthEnabled = true,
  registrationClosed = false,
  trialRegistration = false,
  initialAuthMode = "login",
}: {
  destination: "business" | "worksheet";
  aiEnabled?: boolean;
  devAuthEnabled?: boolean;
  registrationClosed?: boolean;
  trialRegistration?: boolean;
  initialAuthMode?: "login" | "register";
}) {
  const isWorksheet = destination === "worksheet";
  const { resolvedMode, setMode } = useTheme();

  const [session, setSession] = useState<SessionState>();
  useEffect(() => {
    if (!session || !["/login", "/register"].includes(window.location.pathname)) return;
    let active = true;
    api<{ item: { global_role?: string } }>("auth/session", session.token)
      .then((response) => { if (active) window.location.replace(response.item.global_role === "SUPER_ADMIN" ? "/admin" : "/app"); })
      .catch(() => { if (active) window.location.replace("/app"); });
    return () => { active = false; };
  }, [session]);
  const [pendingOnboarding, setPendingOnboarding] = useState<{ actor_id: string; businessName: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [selected, setSelected] = useState("");
  const capabilityScope = session && selected ? `${session.actor_id}:${selected}` : "";
  const [workspaceAccess, setWorkspaceAccess] = useState<{ scope: string; grants?: Record<string, boolean>; error?: string } | null>(null);
  const [accessAttempt, setAccessAttempt] = useState(0);
  const scopedAccess = workspaceAccess?.scope === capabilityScope ? workspaceAccess : null;
  const workspaceCapabilities = scopedAccess?.grants ?? null;
  const [activeProfile, setActiveProfile] = useState<WorkspaceProfile | null>(null);
  const [activeOfferings, setActiveOfferings] = useState<Offering[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  const [activeStudio, setActiveStudio] = useState<StudioId>(isWorksheet ? "worksheet" : "business");
  const [businessSub, setBusinessSub] = useState<BusinessSubmenu>("ringkasan");
  const [creativeSub, setCreativeSub] = useState<"aset" | "draft">("draft");

  useEffect(() => {
    setActiveProfile(null);
    setActiveOfferings([]);
  }, [capabilityScope]);

  useEffect(() => {
    if (!session || !capabilityScope) return;
    const controller = new AbortController();
    const { signal } = controller;
    setWorkspaceAccess(null);
    const load = () => api<{ item: Record<string, boolean> }>(
      `workspaces/${encodeURIComponent(selected)}/capabilities`, session.token, undefined, undefined, "GET", { signal },
    );
    retryTransient(load, signal).then(
      (response) => { if (!signal.aborted) setWorkspaceAccess({ scope: capabilityScope, grants: response.item }); },
      (failure) => {
        if (!signal.aborted) setWorkspaceAccess({ scope: capabilityScope, error: formatUserError(failure, "Izin ruang kerja gagal dimuat.") });
      },
    );
    return () => controller.abort();
  }, [accessAttempt, capabilityScope, selected, session]);

  useEffect(() => {
    if (!workspaceCapabilities) return;
    const productRead = workspaceCapabilities["products.read"] === true;
    const productAccess = productRead || workspaceCapabilities["products.write"] === true;
    const purchaseAccess = productRead && workspaceCapabilities["transactions.create"] === true && workspaceCapabilities["inventory.write"] === true;
    const inventoryAccess = productRead && workspaceCapabilities["inventory.read"] === true && workspaceCapabilities["finance.read"] === true;
    if ((businessSub === "produk" && !productAccess) || (businessSub === "pembelian" && !purchaseAccess) || (businessSub === "persediaan" && !inventoryAccess)) setBusinessSub("ringkasan");
  }, [workspaceCapabilities, businessSub]);
  useEffect(() => {
    if (workspaceCapabilities && !workspaceCapabilities["creative.read"] && activeStudio === "creative") setActiveStudio("business");
  }, [workspaceCapabilities, activeStudio]);

  const [helpOpen, setHelpOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);

  const helpTriggerRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement>(null);
  const searchModalRef = useRef<HTMLDivElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const notifWrapRef = useRef<HTMLDivElement>(null);
  const notifBtnRef = useRef<HTMLButtonElement>(null);

  const closeMobileDrawer = useCallback(() => {
    setMobileOpen(false);
    mobileMenuBtnRef.current?.focus();
  }, []);

  const closeSearchModal = useCallback(() => {
    setSearchOpen(false);
    searchTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (mobileOpen) mobileCloseBtnRef.current?.focus();
  }, [mobileOpen]);

  useEffect(() => {
    if (!searchOpen && !mobileOpen) return;
    const onTrapKey = (e: KeyboardEvent) => {
      if (searchOpen) trapTabKey(e, searchModalRef.current);
      else if (mobileOpen) trapTabKey(e, sidebarRef.current);
    };
    window.addEventListener("keydown", onTrapKey);
    return () => window.removeEventListener("keydown", onTrapKey);
  }, [searchOpen, mobileOpen]);

  useEffect(() => {
    if (!notifOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [notifOpen]);

  // Verify the HttpOnly cookie with the server before restoring a session.
  useEffect(() => {
    let mounted = true;
    setCollapsed(sessionStorage.getItem("marketstudio.sidebar") === "collapsed");
    if (!isWorksheet && typeof window !== "undefined") {
      const h = window.location.hash.replace("#", "").toLowerCase();
      if (h === "intelligence") setActiveStudio("intelligence");
      else if (h === "creative") setActiveStudio("creative");
      else if (h === "pengaturan") setActiveStudio("settings");
    }
    const updateOnline = () => setIsOffline(!navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen((was) => {
          if (was) searchTriggerRef.current?.focus();
          return false;
        });
        setNotifOpen((was) => {
          if (was) notifBtnRef.current?.focus();
          return false;
        });
        setMobileOpen((was) => {
          if (was) mobileMenuBtnRef.current?.focus();
          return false;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);

    // A cached identity is not proof that the server session is still valid.
    api<{
        item: {
          actor_id: string;
          has_workspace?: boolean;
          pending_business_name?: string | null;
          full_name?: string;
          global_role?: string;
        };
      }>("auth/session")
        .then((res) => {
          if (!mounted) return;
          if (res.item.global_role === "SUPER_ADMIN" && ["/login", "/register"].includes(window.location.pathname)) {
            window.location.replace("/admin");
            return;
          }
          if (res.item.has_workspace === false && res.item.actor_id.startsWith("usr_") && res.item.global_role !== "SUPER_ADMIN") {
            setPendingOnboarding({
              actor_id: res.item.actor_id,
              businessName: res.item.pending_business_name ?? "",
            });
            return;
          }
          const hydrated: SessionState = {
            token: "",
            actor_id: res.item.actor_id,
            full_name: res.item.full_name,
          };
          sessionStorage.setItem("marketstudio.session", JSON.stringify({ actor_id: hydrated.actor_id, full_name: hydrated.full_name }));
          setSession(hydrated);
        })
        .catch((failure) => {
          sessionStorage.removeItem("marketstudio.session");
          if (mounted && !(failure instanceof ApiError && failure.status === 401)) {
            setSessionError(formatUserError(failure, "Sesi tidak dapat diperiksa. Coba masuk kembali."));
          }
        })
        .finally(() => {
          if (mounted) setReady(true);
        });

    return () => {
      mounted = false;
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isWorksheet]);

  const signOut = useCallback(async () => {
    try {
      await retryTransient(() => api("auth/logout", session?.token ?? "", {}));
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) {
        setError(formatUserError(failure, "Gagal keluar. Silakan coba lagi."));
        return;
      }
    }
    sessionStorage.removeItem("marketstudio.session");
    localStorage.removeItem("marketstudio.session");
    setSession(undefined);
    setWorkspaces(undefined);
    setSelected("");
    setActiveStudio("business");
    setBusinessSub("ringkasan");
    setError("");
  }, [session?.token]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const preference = `marketstudio.workspace:${session.actor_id}`;
    api<{ items: Workspace[] }>("workspaces", session.token)
      .then(({ items }) => {
        if (!active) return;
        setWorkspaces(items);
        const previous = sessionStorage.getItem(preference);
        setSelected(items.find((item) => item.workspace_id === previous)?.workspace_id ?? items[0]?.workspace_id ?? "");
        setError("");
      })
      .catch((failure) => {
        if (!active) return;
        if (failure?.status === 401) {
          signOut();
        }
        setError(formatUserError(failure, "Ruang kerja gagal dimuat."));
      });
    return () => {
      active = false;
    };
  }, [session, revision, signOut]);

  async function write(path: string, body: object) {
    if (!session) return;
    const scope = `marketstudio.pending:${session.actor_id}:${path}`;
    const serialized = JSON.stringify(body);
    const previous = sessionStorage.getItem(scope);
    const pending = previous ? (JSON.parse(previous) as { serialized: string; key: string }) : undefined;
    if (pending && pending.serialized !== serialized) {
      throw new ApiError(
        409,
        "Hasil permintaan sebelumnya belum diketahui. Kirim ulang data sebelumnya untuk memeriksa hasilnya.",
        "pending_idempotency_conflict",
      );
    }
    const key = pending?.key ?? crypto.randomUUID();
    sessionStorage.setItem(scope, JSON.stringify({ serialized, key }));
    try {
      await api(path, session.token, body, key);
      sessionStorage.removeItem(scope);
    } catch (failure: unknown) {
      const status = (failure as { status?: number })?.status;
      if (status && status < 500 && status !== 401 && status !== 403) {
        sessionStorage.removeItem(scope);
      }
      throw failure;
    }
  }

  const workspace = workspaces?.find((item) => item.workspace_id === selected);

  function getBreadcrumb(): [string, string] {
    if (isWorksheet || activeStudio === "worksheet") return ["Spreadsheet Studio", "Lembar Kerja"];
    if (activeStudio === "business") {
      const subLabel = BUSINESS_SUBMENUS.find((s) => s.id === businessSub)?.label ?? "Ringkasan";
      return ["Business Studio", subLabel];
    }
    if (activeStudio === "intelligence") return ["Intelligence Studio", "Percakapan"];
    if (activeStudio === "creative") {
      const subLabel = CREATIVE_SUBMENUS.find((s) => s.id === creativeSub)?.label ?? "Draft";
      return ["Creative Studio", subLabel];
    }
    return ["Pengaturan", "Workspace & Tema"];
  }

  if (!ready) {
    return (
      <main className="auth-overlay">
        <p role="status">Memuat sesi…</p>
      </main>
    );
  }

  if (!session) {
    return (
      <AuthOnboardingModal
        initialMode={pendingOnboarding ? "onboarding" : registrationClosed ? "login" : initialAuthMode}
        initialActorId={pendingOnboarding?.actor_id ?? ""}
        initialBusinessName={pendingOnboarding?.businessName ?? ""}
        initialError={sessionError}
        devAuthEnabled={devAuthEnabled}
        registrationClosed={registrationClosed}
        trialRegistration={trialRegistration}
        onAuthenticated={(newSession) => {
          setPendingOnboarding(null);
          setSession(newSession);
          setRevision((n) => n + 1);
        }}
      />
    );
  }

  const showPembelianSub = activeProfile
    ? activeProfile.relevance?.purchase ?? (activeProfile.has_inventory || activeProfile.has_raw_materials || activeProfile.has_production)
    : true;
  const showPersediaanSub = activeProfile
    ? activeProfile.relevance?.inventory ?? (activeProfile.has_inventory || activeProfile.has_raw_materials)
    : true;
  const visibleBusinessSubmenus = BUSINESS_SUBMENUS.filter((sub) => {
    if (sub.id === "produk" && workspaceCapabilities?.["products.read"] !== true && workspaceCapabilities?.["products.write"] !== true) return false;
    if (sub.id === "pembelian") return showPembelianSub && workspaceCapabilities?.["products.read"] === true && workspaceCapabilities?.["transactions.create"] === true && workspaceCapabilities?.["inventory.write"] === true;
    if (sub.id === "persediaan") return showPersediaanSub && workspaceCapabilities?.["products.read"] === true && workspaceCapabilities?.["inventory.read"] === true && workspaceCapabilities?.["finance.read"] === true;
    return true;
  });

  const [crumbStudio, crumbSub] = getBreadcrumb();
  const displayName = session.full_name || session.actor_id;

  return (
    <div className="app-shell" data-collapsed={collapsed} data-mobile-open={mobileOpen}>
      <a className="skip-link" href="#konten">
        Lewati ke konten
      </a>
      <div className="sidebar-backdrop" onClick={closeMobileDrawer} aria-hidden="true" />

      <aside ref={sidebarRef} className="sidebar" aria-label="Navigasi utama">
        {/* Sidebar Header: Logo + Collapse */}
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <Image
              src="/marketstudio-logo-navy.png"
              width={150}
              height={38}
              alt="MarketStudio"
              className="sidebar-logo-lockup"
              priority
            />
            <Image
              src="/marketstudio-mark.png"
              width={32}
              height={32}
              alt="MarketStudio"
              className="sidebar-logo-compact"
              priority
            />
          </div>
          <button
            type="button"
            className="sidebar-toggle sidebar-toggle-desktop"
            aria-label={collapsed ? "Perluas sidebar" : "Ringkas sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Perluas sidebar" : "Ringkas sidebar"}
            onClick={() => {
              sessionStorage.setItem("marketstudio.sidebar", collapsed ? "expanded" : "collapsed");
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? <PanelLeftOpen size={18} aria-hidden /> : <PanelLeftClose size={18} aria-hidden />}
            <span className="sr-only">{collapsed ? "Perluas sidebar" : "Ringkas sidebar"}</span>
          </button>
          <button
            ref={mobileCloseBtnRef}
            type="button"
            className="sidebar-toggle sidebar-close-mobile"
            aria-label="Tutup menu navigasi"
            onClick={closeMobileDrawer}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {/* Contextual Nested Studio Navigation (Active Studio Submenu Only) */}
        <nav className="sidebar-nav" aria-label="Navigasi studio">
          {/* 1. Business Studio */}
          <div className="sidebar-group">
            <Link
              href="/app"
              aria-label="Business Studio"
              aria-current={!isWorksheet && activeStudio === "business" ? "page" : undefined}
              className={`nav-link ${!isWorksheet && activeStudio === "business" ? "active-studio" : ""}`}
              onClick={(e) => {
                if (!isWorksheet) {
                  e.preventDefault();
                  setActiveStudio("business");
                  setMobileOpen(false);
                }
              }}
            >
              <span className="nav-link-inner">
                <LayoutDashboard size={18} aria-hidden />
                <span className="sidebar-label">Business Studio</span>
              </span>
              {!isWorksheet && activeStudio === "business" ? (
                <ChevronDown size={15} className="nav-chevron" aria-hidden />
              ) : (
                <ChevronRight size={15} className="nav-chevron" aria-hidden />
              )}
            </Link>
            {!isWorksheet && activeStudio === "business" && (
              <div className="sidebar-submenu" role="group" aria-label="Submenu Business Studio">
                {visibleBusinessSubmenus.map((sub) => {
                  const Icon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="submenu-link"
                      aria-current={businessSub === sub.id ? "page" : undefined}
                      onClick={() => {
                        setBusinessSub(sub.id);
                        setMobileOpen(false);
                      }}
                    >
                      <Icon size={15} aria-hidden />
                      <span>{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Intelligence Studio */}
          <div className="sidebar-group">
            <button
              type="button"
              aria-label="Intelligence Studio"
              aria-current={activeStudio === "intelligence" ? "page" : undefined}
              className={`nav-link ${activeStudio === "intelligence" ? "active-studio" : ""}`}
              onClick={() => {
                if (isWorksheet) {
                  window.location.href = "/app#intelligence";
                  return;
                }
                setActiveStudio("intelligence");
                setMobileOpen(false);
              }}
            >
              <span className="nav-link-inner">
                <Sparkles size={18} aria-hidden />
                <span className="sidebar-label">Intelligence Studio</span>
              </span>
            </button>
          </div>

          {/* 3. Spreadsheet Studio (single NavLink, no submenu) */}
          {workspaceCapabilities?.["spreadsheet.read"] && <div className="sidebar-group">
            <Link
              href="/worksheet"
              aria-label="Spreadsheet Studio"
              aria-current={isWorksheet ? "page" : undefined}
              title="Spreadsheet Studio"
              className={`nav-link ${isWorksheet ? "active-studio" : ""}`}
              onClick={() => setMobileOpen(false)}
            >
              <span className="nav-link-inner">
                <Sheet size={18} aria-hidden />
                <span className="sidebar-label">Spreadsheet Studio</span>
              </span>
            </Link>
          </div>}

          {/* 4. Creative Studio */}
          {workspaceCapabilities?.["creative.read"] && <div className="sidebar-group">
            <button
              type="button"
              aria-label="Creative Studio"
              aria-current={activeStudio === "creative" ? "page" : undefined}
              className={`nav-link ${activeStudio === "creative" ? "active-studio" : ""}`}
              onClick={() => {
                if (isWorksheet) {
                  window.location.href = "/app#creative";
                  return;
                }
                setActiveStudio("creative");
                setMobileOpen(false);
              }}
            >
              <span className="nav-link-inner">
                <Palette size={18} aria-hidden />
                <span className="sidebar-label">Creative Studio</span>
              </span>
              {activeStudio === "creative" ? (
                <ChevronDown size={15} className="nav-chevron" aria-hidden />
              ) : (
                <ChevronRight size={15} className="nav-chevron" aria-hidden />
              )}
            </button>
            {!isWorksheet && activeStudio === "creative" && (
              <div className="sidebar-submenu" role="group" aria-label="Submenu Creative Studio">
                {CREATIVE_SUBMENUS.map((sub) => {
                  const Icon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="submenu-link"
                      aria-current={creativeSub === sub.id ? "page" : undefined}
                      onClick={() => {
                        setCreativeSub(sub.id);
                        setMobileOpen(false);
                      }}
                    >
                      <Icon size={15} aria-hidden />
                      <span>{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>}

        </nav>

        {/* Bottom Sidebar: Pengaturan, Bantuan, Usaha Aktif, Profil */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-footer-btn"
            aria-current={activeStudio === "settings" ? "page" : undefined}
            onClick={() => {
              if (isWorksheet) {
                window.location.href = "/app#pengaturan";
                return;
              }
              setActiveStudio("settings");
              setMobileOpen(false);
            }}
          >
            <Settings size={17} aria-hidden />
            <span className="sidebar-label">Pengaturan</span>
          </button>

          <button
            ref={helpTriggerRef}
            type="button"
            className="sidebar-footer-btn"
            onClick={() => setHelpOpen(true)}
          >
            <HelpCircle size={17} aria-hidden />
            <span className="sidebar-label">Bantuan</span>
          </button>

          {/* Usaha Aktif Card */}
          <div className="sidebar-business-card" title={workspace ? `Bisnis: ${workspace.name}` : "Pilih bisnis"}>
            <div className="business-avatar" aria-hidden="true">
              <Building2 size={16} />
            </div>
            <div className="business-details sidebar-label">
              <span className="business-name">{workspace?.name ?? "Belum ada usaha"}</span>
              <span className="business-type">
                <span className="status-dot-live" aria-hidden />
                {workspace ? "Usaha Aktif" : "Pilih workspace"}
              </span>
            </div>
            {!!workspaces?.length && (
              <label className="workspace-compact-select-wrap">
                <span className="sr-only">Ruang kerja</span>
                <select
                  value={selected}
                  aria-label="Ruang kerja"
                  className="workspace-compact-select"
                  onChange={(event) => {
                    setSelected(event.target.value);
                    sessionStorage.setItem(`marketstudio.workspace:${session.actor_id}`, event.target.value);
                  }}
                >
                  {workspaces.map((item) => (
                    <option key={item.workspace_id} value={item.workspace_id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <ChevronsUpDown size={14} className="selector-chevron sidebar-label" aria-hidden="true" />
              </label>
            )}
          </div>

          {/* User Profile + Keluar */}
          <div className="sidebar-user-card" title={`Masuk sebagai: ${displayName}`}>
            <div className="user-compact-info">
              <div className="user-avatar" aria-hidden="true">
                {displayName.slice(0, 2).toUpperCase()}
              </div>
              <div className="user-details sidebar-label">
                <span className="user-name">{displayName}</span>
                <span className="user-role">Pemilik Usaha</span>
              </div>
            </div>
            <button
              type="button"
              className="user-signout-btn"
              title="Keluar"
              aria-label="Keluar"
              onClick={signOut}
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="sidebar-label">Keluar</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="app-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={mobileMenuBtnRef}
              type="button"
              className="icon-btn mobile-menu-btn"
              aria-label="Buka menu navigasi"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={19} aria-hidden />
            </button>
            <nav aria-label="Breadcrumb" className="topbar-breadcrumb">
              <span className="text-[var(--brand)]">{crumbStudio}</span>
              <span className="topbar-breadcrumb-sep">/</span>
              <span>{crumbSub}</span>
            </nav>
          </div>

          <div className="topbar-right">
            <button
              ref={searchTriggerRef}
              type="button"
              className="topbar-search-trigger hidden sm:inline-flex"
              onClick={() => setSearchOpen(true)}
              aria-keyshortcuts="Control+K Meta+K"
            >
              <Search size={15} aria-hidden />
              <span>Cari data atau fitur…</span>
              <span className="kbd-chip">Ctrl+K</span>
            </button>

            <button
              type="button"
              className="icon-btn"
              aria-label={resolvedMode === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap"}
              title={resolvedMode === "dark" ? "Mode Terang" : "Mode Gelap"}
              onClick={() => setMode(resolvedMode === "dark" ? "light" : "dark")}
            >
              {resolvedMode === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
            </button>

            <div className="relative" ref={notifWrapRef}>
              <button
                ref={notifBtnRef}
                type="button"
                className="icon-btn"
                aria-label="Notifikasi operasional"
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((v) => !v)}
              >
                <Bell size={17} aria-hidden />
              </button>
              {notifOpen && (
                <div
                  role="dialog"
                  aria-label="Notifikasi operasional"
                  className="absolute right-0 mt-2 w-72 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl z-40"
                >
                  <div className="flex items-center justify-between mb-2">
                    <strong className="text-xs">Status Operasional</strong>
                    <button type="button" className="link-btn text-xs" onClick={() => setNotifOpen(false)}>Tutup</button>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] m-0">
                    {workspace
                      ? workspace.is_demo
                        ? `Memantau data simulasi ${workspace.name}.`
                        : `Memantau ${workspace.name} secara aktual.`
                      : "Buat ruang kerja usaha untuk mulai memantau stok dan transaksi."}
                  </p>
                </div>
              )}
            </div>

            {workspace && (
              <div className="topbar-badge hidden md:inline-flex" title="Ruang kerja aktif">
                {workspace.name}
              </div>
            )}
          </div>
        </header>

        {workspace?.is_demo && (
          <div role="status" className="px-6 py-2.5 bg-[var(--warning-bg)] border-b border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-medium">
            DATA SIMULASI
          </div>
        )}

        {isOffline && (
          <div role="status" className="px-6 py-2.5 bg-[var(--warning-bg)] border-b border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-medium flex items-center gap-2">
            <WifiOff size={15} aria-hidden />
            <span>Koneksi internet terputus. Perubahan baru memerlukan koneksi ke server lokal.</span>
          </div>
        )}

        <main id="konten" tabIndex={-1} className={`studio-main${isWorksheet ? " studio-main-worksheet" : ""}`}>
          {error && (
            <div className="state-box error" role="alert">
              <p className="text-sm font-medium">{error}</p>
              <button type="button" className="btn-secondary" onClick={() => setRevision((n) => n + 1)}>
                Muat ulang ruang kerja
              </button>
            </div>
          )}

          {/* Create workspace panel: only on empty state or in Pengaturan */}
          {!isWorksheet && workspaces && (workspaces.length === 0 || activeStudio === "settings") && (
            <>
              {!workspace && (
                <div className="studio-heading">
                  <h1>Ruang kerja</h1>
                  <p className="text-sm text-[var(--text-muted)] m-0">
                    Buat profil usaha pertama Anda untuk mulai mencatat transaksi dan memantau performa.
                  </p>
                </div>
              )}
              <details open={workspaces.length === 0} className="panel">
              <summary className="cursor-pointer font-semibold text-sm">Buat profil usaha</summary>
              <div className="mt-3 max-w-md">
                <ActionForm
                  label="Buat ruang kerja"
                  onSubmit={async (data) => {
                    await write("workspaces", {
                      name: String(data.get("name") ?? ""),
                      business_type: String(data.get("type") ?? "umkm_hybrid"),
                      timezone: "Asia/Jakarta",
                    });
                    setRevision((n) => n + 1);
                  }}
                >
                  <label>
                    Nama usaha
                    <input name="name" required />
                  </label>
                  <label>
                    Jenis usaha
                    <select name="type">
                      <option value="umkm_goods">Perdagangan barang</option>
                      <option value="umkm_service">Jasa</option>
                      <option value="umkm_hybrid">Barang dan jasa</option>
                    </select>
                  </label>
                </ActionForm>
              </div>
              </details>
            </>
          )}

          {workspace && scopedAccess?.error && activeStudio !== "settings" ? (
            <Panel title="Izin ruang kerja gagal dimuat">
              <p role="alert">{scopedAccess.error}</p>
              <button type="button" onClick={() => setAccessAttempt((attempt) => attempt + 1)}>Coba lagi</button>
            </Panel>
          ) : isWorksheet && workspaces?.length === 0 ? (
            <Panel title="Siapkan ruang kerja">
              <p className="mb-3 text-sm">Buat profil usaha di Business Studio untuk memakai lembar kerja.</p>
              <Link className="text-link" href="/app">
                <ArrowLeft size={16} aria-hidden />
                Kembali ke Business Studio
              </Link>
            </Panel>
          ) : isWorksheet && workspace && !workspaceCapabilities ? (
            <p role="status">Memeriksa akses lembar kerja…</p>
          ) : isWorksheet && workspace && !workspaceCapabilities?.["spreadsheet.read"] ? (
            <Panel title="Akses lembar kerja tidak tersedia"><p role="status">Akun ini tidak memiliki akses ke lembar kerja.</p></Panel>
          ) : !workspace && activeStudio === "settings" ? (
            <PengaturanView
              profile={null}
              token={session.token}
              onProfileUpdated={() => {}}
              onCreateWorkspace={async (data) => {
                await write("workspaces", {
                  name: String(data.get("name") ?? ""),
                  business_type: String(data.get("type") ?? "umkm_hybrid"),
                  timezone: "Asia/Jakarta",
                });
                setRevision((n) => n + 1);
              }}
            />
          ) : (
            workspace && (
              <WorkspaceView
                key={`${session.actor_id}:${workspace.workspace_id}`}
                workspace={workspace}
                actorId={session.actor_id}
                userName={displayName}
                token={session.token}
                write={write}
                isWorksheet={isWorksheet}
                activeStudio={activeStudio}
                businessSub={businessSub}
                creativeSub={creativeSub}
                aiEnabled={aiEnabled}
                capabilities={workspaceCapabilities}
                canReadProducts={workspaceCapabilities?.["products.read"] === true}
                canWriteProducts={workspaceCapabilities?.["products.write"] === true}
                canCreateTransactions={workspaceCapabilities?.["transactions.create"] === true}
                canWriteInventory={workspaceCapabilities?.["inventory.write"] === true}
                canWriteCreative={workspaceCapabilities?.["creative.write"] === true}
                onNavigateSubmenu={(sub) => {
                  setActiveStudio("business");
                  setBusinessSub(sub);
                }}
                onNavigateStudio={(st, sub) => {
                  if (st === "intelligence" && (sub === "simulasi" || sub === "benchmark")) {
                    setActiveStudio("business");
                    setBusinessSub(sub);
                  } else {
                    setActiveStudio(st);
                  }
                }}
                onProfileSync={(p) => {
                  setActiveProfile(p);
                  if (p) {
                    const allowBuy = p.relevance?.purchase ?? (p.has_inventory || p.has_raw_materials || p.has_production);
                    const allowStock = p.relevance?.inventory ?? (p.has_inventory || p.has_raw_materials);
                    if (businessSub === "pembelian" && !allowBuy) setBusinessSub("ringkasan");
                    if (businessSub === "persediaan" && !allowStock) setBusinessSub("ringkasan");
                  }
                }}
                onOfferingsSync={setActiveOfferings}
                onWorkspaceCreated={() => setRevision((n) => n + 1)}
              />
            )
          )}
        </main>
      </div>

      {/* Quick Search Modal (Ctrl+K) */}
      {searchOpen && (
        <div className="modal-backdrop" onClick={closeSearchModal}>
          <div ref={searchModalRef} role="dialog" aria-modal="true" aria-label="Pencarian cepat" className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 flex-1">
                <Search size={17} className="text-[var(--text-muted)]" aria-hidden />
                <input
                  autoFocus
                  type="search"
                  placeholder="Cari menu, fitur, atau istilah keuangan (HPP, BEP, FEFO)…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <button type="button" className="icon-btn" aria-label="Tutup pencarian" onClick={closeSearchModal}>
                <X size={17} aria-hidden />
              </button>
            </div>
            <div className="grid gap-1.5 max-h-72 overflow-y-auto">
              {[
                ...visibleBusinessSubmenus.map((s) => ({
                  key: `biz-${s.id}`,
                  label: `Business Studio → ${s.label}`,
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub(s.id);
                  },
                })),
                ...(workspaceCapabilities?.["creative.read"] ? CREATIVE_SUBMENUS : []).map((s) => ({
                  key: `cre-${s.id}`,
                  label: `Creative Studio → ${s.label}`,
                  run: () => {
                    setActiveStudio("creative");
                    setCreativeSub(s.id);
                  },
                })),
                ...(workspaceCapabilities?.["spreadsheet.read"] ? [{
                  key: "wks",
                  label: "Spreadsheet Studio → Lembar Kerja",
                  run: () => {
                    window.location.href = "/worksheet";
                  },
                }] : []),
                {
                  key: "set",
                  label: "Pengaturan → Tema & Kapabilitas Usaha",
                  run: () => setActiveStudio("settings"),
                },
                ...(workspaceCapabilities?.["transactions.create"] && workspaceCapabilities?.["products.read"] ? [{
                  key: "act-sale",
                  label: "Aksi Cepat → Catat Penjualan",
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub("penjualan");
                  },
                }] : []),
                ...(showPembelianSub && workspaceCapabilities?.["products.read"] && workspaceCapabilities?.["transactions.create"] && workspaceCapabilities?.["inventory.write"]
                  ? [
                      {
                        key: "act-buy",
                        label: "Aksi Cepat → Catat Pembelian",
                        run: () => {
                          setActiveStudio("business");
                          setBusinessSub("pembelian");
                        },
                      },
                    ]
                  : []),
                ...(workspaceCapabilities?.["products.write"] ? [{
                  key: "act-add",
                  label: "Aksi Cepat → Tambah Produk / Jasa",
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub("produk");
                  },
                }] : []),
                ...(workspaceCapabilities?.["products.read"] ? activeOfferings : []).map((o) => ({
                  key: `off-${o.offering_id}`,
                  label: `Katalog → ${o.name} (${idr(o.unit_price_idr)}/${o.unit})`,
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub("produk");
                  },
                })),
                ...(Object.keys(GLOSSARY) as GlossaryKey[]).map((k) => ({
                  key: `glo-${k}`,
                  label: `Glosarium → ${GLOSSARY[k].title}`,
                  run: () => setHelpOpen(true),
                })),
              ]
                .filter((item) => item.label.toLowerCase().includes(searchQuery.toLowerCase()))
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="btn-secondary !justify-start text-xs"
                    onClick={() => {
                      setSearchOpen(false);
                      item.run();
                    }}
                  >
                    {item.label}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      <BantuanGlossaryDrawer open={helpOpen} onClose={() => setHelpOpen(false)} triggerRef={helpTriggerRef} />
    </div>
  );
}

function WorkspaceView({
  workspace,
  actorId,
  userName,
  token,
  write,
  isWorksheet,
  activeStudio,
  businessSub,
  creativeSub,
  aiEnabled = true,
  capabilities,
  canReadProducts,
  canWriteProducts,
  canCreateTransactions,
  canWriteInventory,
  canWriteCreative,
  onNavigateSubmenu,
  onNavigateStudio,
  onProfileSync,
  onOfferingsSync,
  onWorkspaceCreated,
}: {
  workspace: Workspace;
  actorId: string;
  userName: string;
  token: string;
  write: (path: string, body: object) => Promise<void>;
  isWorksheet: boolean;
  activeStudio: StudioId;
  businessSub: BusinessSubmenu;
  creativeSub: "aset" | "draft";
  aiEnabled?: boolean;
  capabilities: Record<string, boolean> | null;
  canReadProducts: boolean;
  canWriteProducts: boolean;
  canCreateTransactions: boolean;
  canWriteInventory: boolean;
  canWriteCreative: boolean;
  onNavigateSubmenu: (sub: BusinessSubmenu) => void;
  onNavigateStudio: (studio: StudioId, sub?: string) => void;
  onProfileSync: (p: WorkspaceProfile | null) => void;
  onOfferingsSync: (items: Offering[]) => void;
  onWorkspaceCreated: () => void;
}) {
  const path = `workspaces/${workspace.workspace_id}`;
  const [aiConsent, setAiConsent] = useState(false);
  const preferenceKey = `marketstudio.ai-preferences:${actorId}:${workspace.workspace_id}`;
  const [aiPreferences, setAiPreferences] = useState<AiPreferences>({ detail: "standard", instructions: "" });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
      if (saved && ["simple", "standard", "detailed"].includes(saved.detail) && typeof saved.instructions === "string") {
        setAiPreferences({ detail: saved.detail, instructions: saved.instructions.slice(0, 1000) });
      }
    } catch {
      // Preferences are optional. A failed read leaves the standard defaults.
    }
  }, [preferenceKey]);
  const chatAllowed = capabilities?.["ai.chat"] === true;
  const reviewAllowed = capabilities?.["ai.review"] === true && (aiEnabled || aiConsent);
  const creativeAllowed = canWriteCreative && capabilities?.["creative.generate"] === true;
  const consentControl = !aiEnabled && (
    <div className="grid gap-2 rounded-lg border border-[var(--border)] p-3 text-sm">
      <p>Data yang diperlukan untuk chat atau pembuatan gambar dapat dikirim ke penyedia AI, termasuk pesan, deskripsi gambar, dan hasil pembacaan data usaha sesuai izin akun Anda.</p>
      <button type="button" className="btn-secondary w-fit" onClick={() => setAiConsent((value) => !value)}>
        {aiConsent ? "Cabut persetujuan AI" : "Setujui pengiriman data untuk AI"}
      </button>
    </div>
  );
  const [date, setDate] = useState(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: workspace.timezone }).format(new Date()),
  );
  const [rangeDays, setRangeDays] = useState(7);
  const [profile, setProfile] = useState<WorkspaceProfile | null>(null);
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [archivedOfferings, setArchivedOfferings] = useState<Offering[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [report, setReport] = useState<DailyReport>();
  const [rangeReport, setRangeReport] = useState<RangeReport>();
  const [loadingReport, setLoadingReport] = useState(true);
  const [loadingRange, setLoadingRange] = useState(true);
  const [error, setError] = useState("");
  const [secondaryError, setSecondaryError] = useState("");
  const [rangeError, setRangeError] = useState("");
  const [revision, setRevision] = useState(0);
  const [aiReview, setAiReview] = useState<AIReviewItem>();
  const [loadingReview, setLoadingReview] = useState(false);
  const [reviewError, setReviewError] = useState("");

  useEffect(() => {
    let active = true;
    setAiReview(undefined);
    setReviewError("");
    setSecondaryError("");
    setError("");
    setReport(undefined);
    setLoadingReport(true);

    const primaryPromise = Promise.allSettled([
      isWorksheet ? Promise.resolve(undefined) : canReadProducts ? api<{ items: Offering[] }>(`${path}/offerings?status=active`, token) : Promise.resolve({ items: [] as Offering[] }),
      api<{ report: DailyReport }>(`${path}/reports/daily?date=${encodeURIComponent(date)}`, token),
    ]);

    const secondaryPromise = isWorksheet
      ? Promise.resolve(undefined)
      : Promise.allSettled([
          canReadProducts ? api<{ items: Offering[] }>(`${path}/offerings?status=archived`, token) : Promise.resolve({ items: [] as Offering[] }),
          api<{ items: InventoryBatch[] }>(`${path}/inventory/batches`, token),
          api<{ item: WorkspaceProfile }>(`${path}/profile`, token),
        ]);

    primaryPromise
      .then(([catalogRes, dailyRes]) => {
        if (!active) return;
        if (catalogRes.status === "fulfilled" && catalogRes.value) {
          setOfferings(catalogRes.value.items);
          onOfferingsSync(catalogRes.value.items);
        } else if (catalogRes.status === "rejected") {
          setSecondaryError((prev) =>
            prev ? `${prev} Katalog produk gagal dimuat.` : "Katalog produk gagal dimuat.",
          );
        }
        if (dailyRes.status === "fulfilled") {
          setReport(dailyRes.value.report);
          setError("");
        } else {
          setReport(undefined);
          setError(formatUserError(dailyRes.reason, "Laporan harian gagal dimuat."));
        }
      })
      .finally(() => {
        if (active) setLoadingReport(false);
      });

    secondaryPromise.then((settled) => {
      if (!active || !settled) return;
      const [archRes, batchRes, profRes] = settled;
      const warnings: string[] = [];
      if (archRes.status === "fulfilled") setArchivedOfferings(archRes.value.items);
      else warnings.push("arsip produk");
      if (batchRes.status === "fulfilled") setBatches(batchRes.value.items);
      else warnings.push("batch FEFO");
      if (profRes.status === "fulfilled") {
        setProfile(profRes.value.item);
        onProfileSync(profRes.value.item);
      } else warnings.push("profil kapabilitas");
      if (warnings.length) {
        setSecondaryError(`Sebagian data pendukung (${warnings.join(", ")}) gagal dimuat.`);
      }
    });

    return () => {
      active = false;
    };
  }, [date, path, token, revision, isWorksheet, canReadProducts]);

  useEffect(() => {
    if (isWorksheet) return;
    let active = true;
    setRangeReport(undefined);
    setRangeError("");
    setLoadingRange(true);
    api<{ item: RangeReport }>(
      `${path}/reports/range?end_date=${encodeURIComponent(date)}&days=${rangeDays}`,
      token,
    )
      .then((res) => {
        if (!active) return;
        setRangeReport(res.item);
        setRangeError("");
      })
      .catch((failure) => {
        if (active) {
          setRangeReport(undefined);
          setRangeError(formatUserError(failure, "Grafik periode gagal dimuat."));
        }
      })
      .finally(() => {
        if (active) setLoadingRange(false);
      });
    return () => {
      active = false;
    };
  }, [date, rangeDays, path, token, revision, isWorksheet]);

  async function runAiReview() {
    setLoadingReview(true);
    setReviewError("");
    try {
      const { item } = await api<{ item: AIReviewItem }>(
        `${path}/reports/daily/ai-review`,
        token,
        { date },
        undefined,
        "POST",
        { aiConsent },
      );
      setAiReview(item);
    } catch (failure) {
      setReviewError(formatUserError(failure, "AI Review gagal dijalankan."));
    } finally {
      setLoadingReview(false);
    }
  }

  async function save(endpoint: string, body: object) {
    await write(`${path}/${endpoint}`, body);
    setRevision((n) => n + 1);
  }

  if (isWorksheet) {
    const reportSummary =
      report && !error
        ? `Omzet ${idr(report.revenue_idr)} · ${report.period.date} (${report.period.timezone}) · Laporan harian`
        : undefined;
    return <Worksheet path={`${path}/workbook`} token={token} reportSummary={reportSummary} />;
  }

  if (activeStudio === "intelligence") {
    return (
      <div className="grid gap-3">
      {chatAllowed && consentControl}
      {(!chatAllowed || aiEnabled || aiConsent) && <IntelligenceStudioView
        submenu="ai-review"
        workspace={workspace}
        actorId={actorId}
        token={token}
        offerings={offerings}
        aiEnabled={chatAllowed}
        aiConsent={aiConsent}
        aiPreferences={aiPreferences}
        aiReview={aiReview}
        loadingReview={loadingReview}
        reviewError={reviewError}
        onRunAiReview={runAiReview}
        hasReport={!!report && reviewAllowed}
      />}
      </div>
    );
  }

  if (activeStudio === "creative") {
    return (
      <div className="grid gap-3">
      {creativeSub === "draft" && (creativeAllowed ? consentControl : capabilities && (
        <p role="status" className="text-sm text-[var(--text-muted)]">AI belum tersedia pada lingkungan ini.</p>
      ))}
      <CreativeStudioView
        submenu={creativeSub}
        workspace={workspace}
        actorId={actorId}
        token={token}
        offerings={offerings}
        aiEnabled={creativeAllowed && (aiEnabled || aiConsent)}
        aiConsent={aiConsent}
        canWrite={canWriteCreative}
      />
      </div>
    );
  }

  if (activeStudio === "settings") {
    return (
      <PengaturanView
        workspace={workspace}
        profile={profile}
        token={token}
        aiPreferences={aiPreferences}
        onAiPreferencesUpdated={(preferences) => {
          localStorage.setItem(preferenceKey, JSON.stringify(preferences));
          setAiPreferences(preferences);
        }}
        onProfileUpdated={(p) => {
          setProfile(p);
          onProfileSync(p);
        }}
        onCreateWorkspace={async (data) => {
          await write("workspaces", {
            name: String(data.get("name") ?? ""),
            business_type: String(data.get("type") ?? "umkm_hybrid"),
            timezone: "Asia/Jakarta",
          });
          onWorkspaceCreated();
        }}
      />
    );
  }

  // Business Studio 6 Submenus
  if (businessSub === "simulasi" || businessSub === "benchmark") {
    return <IntelligenceStudioView submenu={businessSub} workspace={workspace} actorId={actorId} token={token} offerings={offerings} aiEnabled={aiEnabled} aiReview={aiReview} loadingReview={loadingReview} reviewError={reviewError} onRunAiReview={runAiReview} hasReport={!!report} />;
  }

  if (businessSub === "produk") {
    return (
      <ProdukSubmenuView
        canRead={canReadProducts}
        canWrite={canWriteProducts}
        offerings={offerings}
        archivedOfferings={archivedOfferings}
        profile={profile}
        save={save}
        onReload={() => setRevision((n) => n + 1)}
      />
    );
  }
  if (businessSub === "pembelian") {
    return (
      <PembelianSubmenuView
        canCreate={canCreateTransactions && canWriteInventory}
        offerings={offerings}
        profile={profile}
        report={report}
        loadingReport={loadingReport}
        reportError={error}
        onRetryReport={() => setRevision((n) => n + 1)}
        save={save}
      />
    );
  }
  if (businessSub === "penjualan") {
    return (
      <PenjualanSubmenuView
        canCreate={canCreateTransactions}
        offerings={canWriteInventory ? offerings : offerings.filter((offering) => !offering.requires_stock_movement)}
        report={report}
        loadingReport={loadingReport}
        reportError={error}
        onRetryReport={() => setRevision((n) => n + 1)}
        save={save}
      />
    );
  }
  if (businessSub === "persediaan") {
    return (
      <PersediaanFefoSubmenuView
        offerings={offerings}
        batches={batches}
        profile={profile}
        report={report}
        loadingReport={loadingReport}
        reportError={error}
        onRetryReport={() => setRevision((n) => n + 1)}
      />
    );
  }
  if (businessSub === "keuangan") {
    return (
      <KeuanganSubmenuView
        report={report}
        loadingReport={loadingReport}
        reportError={error}
        onRetryReport={() => setRevision((n) => n + 1)}
      />
    );
  }

  return (
    <>
      {secondaryError && (
        <div role="status" className="px-4 py-2.5 rounded-xl bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-medium flex items-center justify-between gap-2">
          <span>{secondaryError}</span>
          <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setRevision((n) => n + 1)}>
            Coba lagi
          </button>
        </div>
      )}
      <RingkasanBentoView
      workspace={workspace}
      profile={profile}
      userName={userName}
      date={date}
      onDateChange={(d) => {
        setReport(undefined);
        setDate(d);
      }}
      rangeDays={rangeDays}
      onRangeDaysChange={setRangeDays}
      offerings={offerings}
      archivedOfferings={archivedOfferings}
      batches={batches}
      report={report}
      rangeReport={rangeReport}
      loadingReport={loadingReport}
      loadingRange={loadingRange}
      reportError={error}
      rangeError={rangeError}
      onRetryReport={() => setRevision((n) => n + 1)}
      onRetryRange={() => setRevision((n) => n + 1)}
      save={save}
      aiEnabled={reviewAllowed}
      aiReview={aiReview}
      loadingReview={loadingReview}
      reviewError={reviewError}
      onRunAiReview={runAiReview}
      onNavigateSubmenu={onNavigateSubmenu}
      onNavigateStudio={onNavigateStudio}
    />
    </>
  );
}
