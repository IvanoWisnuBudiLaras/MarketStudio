"use client";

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
  CommerceStudioView,
  CreativeStudioView,
  IntelligenceStudioView,
  PengaturanView,
  SocialStudioView,
  type StudioId,
} from "./other-studios";
import { BantuanGlossaryDrawer, GLOSSARY, trapTabKey, type GlossaryKey } from "./glossary";
import { useTheme } from "./theme";

const Worksheet = dynamic(() => import("./worksheet/editor"), {
  ssr: false,
  loading: () => <p role="status">Memuat editor…</p>,
});
const worksheetMedia = "(min-width: 1024px)";

type SessionState = { token: string; actor_id: string; full_name?: string };

const BUSINESS_SUBMENUS: { id: BusinessSubmenu; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "ringkasan", label: "Ringkasan", icon: LayoutDashboard },
  { id: "produk", label: "Produk & Jasa", icon: Package },
  { id: "pembelian", label: "Pembelian", icon: ShoppingCart },
  { id: "penjualan", label: "Penjualan", icon: ShoppingBag },
  { id: "persediaan", label: "Persediaan", icon: Boxes },
  { id: "keuangan", label: "Keuangan", icon: Coins },
];

const INTEL_SUBMENUS: { id: "ai-review" | "simulasi" | "benchmark"; label: string; icon: typeof Sparkles }[] = [
  { id: "ai-review", label: "AI Business Review", icon: Sparkles },
  { id: "simulasi", label: "Simulasi Harga & BEP", icon: Calculator },
  { id: "benchmark", label: "Benchmark Harga", icon: TrendingUp },
];

const CREATIVE_SUBMENUS: { id: "aset" | "draft"; label: string; icon: typeof Palette }[] = [
  { id: "aset", label: "Aset Visual", icon: Palette },
  { id: "draft", label: "Draft Poster & Copy", icon: Sparkles },
];

const COMMERCE_SUBMENUS: { id: "katalog" | "kanal"; label: string; icon: typeof Store }[] = [
  { id: "katalog", label: "Katalog Publik", icon: Globe },
  { id: "kanal", label: "Kanal Marketplace", icon: Store },
];

export default function Studio({
  destination,
  aiEnabled = true,
  devAuthEnabled = true,
}: {
  destination: "business" | "worksheet";
  aiEnabled?: boolean;
  devAuthEnabled?: boolean;
}) {
  const isWorksheet = destination === "worksheet";
  const { resolvedMode, setMode } = useTheme();
  const visibleIntelSubmenus = aiEnabled
    ? INTEL_SUBMENUS
    : INTEL_SUBMENUS.filter((s) => s.id !== "ai-review");

  const [session, setSession] = useState<SessionState>();
  const [pendingOnboarding, setPendingOnboarding] = useState<{ actor_id: string; businessName: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [selected, setSelected] = useState("");
  const [activeProfile, setActiveProfile] = useState<WorkspaceProfile | null>(null);
  const [activeOfferings, setActiveOfferings] = useState<Offering[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [worksheetAvailable, setWorksheetAvailable] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  const [activeStudio, setActiveStudio] = useState<StudioId>(isWorksheet ? "worksheet" : "business");
  const [businessSub, setBusinessSub] = useState<BusinessSubmenu>("ringkasan");
  const [intelSub, setIntelSub] = useState<"ai-review" | "simulasi" | "benchmark">(
    aiEnabled ? "ai-review" : "simulasi",
  );
  const [creativeSub, setCreativeSub] = useState<"aset" | "draft">("draft");
  const [commerceSub, setCommerceSub] = useState<"katalog" | "kanal">("katalog");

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

  // Hydrate session from sessionStorage or HttpOnly cookie (/api/auth/session)
  useEffect(() => {
    let mounted = true;
    setCollapsed(sessionStorage.getItem("marketstudio.sidebar") === "collapsed");
    if (!isWorksheet && typeof window !== "undefined") {
      const h = window.location.hash.replace("#", "").toLowerCase();
      if (h === "intelligence") setActiveStudio("intelligence");
      else if (h === "creative") setActiveStudio("creative");
      else if (h === "commerce") setActiveStudio("commerce");
      else if (h === "social") setActiveStudio("social");
      else if (h === "pengaturan") setActiveStudio("settings");
    }
    const media = window.matchMedia(worksheetMedia);
    const updateMedia = () => setWorksheetAvailable(media.matches);
    updateMedia();
    media.addEventListener("change", updateMedia);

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

    const stored = sessionStorage.getItem("marketstudio.session");
    if (stored) {
      try {
        setSession(JSON.parse(stored));
      } catch {
        sessionStorage.removeItem("marketstudio.session");
      }
      setReady(true);
    } else {
      api<{
        item: {
          actor_id: string;
          has_workspace?: boolean;
          pending_business_name?: string | null;
          full_name?: string;
        };
      }>("auth/session")
        .then((res) => {
          if (!mounted) return;
          if (res.item.has_workspace === false && res.item.actor_id.startsWith("usr_")) {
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
          sessionStorage.setItem("marketstudio.session", JSON.stringify(hydrated));
          setSession(hydrated);
        })
        .catch(() => {
          // No active cookie session
        })
        .finally(() => {
          if (mounted) setReady(true);
        });
    }

    return () => {
      mounted = false;
      media.removeEventListener("change", updateMedia);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isWorksheet]);

  const signOut = useCallback(async () => {
    try {
      await api("auth/logout", session?.token ?? "", {});
    } catch {
      // Clear local state regardless
    }
    sessionStorage.removeItem("marketstudio.session");
    localStorage.removeItem("marketstudio.session");
    setSession(undefined);
    setWorkspaces(undefined);
    setSelected("");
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
    if (activeStudio === "intelligence") {
      const subLabel = visibleIntelSubmenus.find((s) => s.id === intelSub)?.label ?? "Simulasi Harga & BEP";
      return ["Intelligence Studio", subLabel];
    }
    if (activeStudio === "creative") {
      const subLabel = CREATIVE_SUBMENUS.find((s) => s.id === creativeSub)?.label ?? "Draft";
      return ["Creative Studio", subLabel];
    }
    if (activeStudio === "commerce") {
      const subLabel = COMMERCE_SUBMENUS.find((s) => s.id === commerceSub)?.label ?? "Katalog";
      return ["Commerce Studio", subLabel];
    }
    if (activeStudio === "social") return ["Social Studio", "Persiapan Konten"];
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
        initialMode={pendingOnboarding ? "onboarding" : "login"}
        initialActorId={pendingOnboarding?.actor_id ?? ""}
        initialBusinessName={pendingOnboarding?.businessName ?? ""}
        devAuthEnabled={devAuthEnabled}
        onAuthenticated={(newSession) => {
          setPendingOnboarding(null);
          setSession(newSession);
          setRevision((n) => n + 1);
        }}
      />
    );
  }

  const showPembelianSub = activeProfile
    ? activeProfile.has_inventory || activeProfile.has_raw_materials || activeProfile.has_production
    : true;
  const showPersediaanSub = activeProfile
    ? activeProfile.has_inventory || activeProfile.has_raw_materials
    : true;
  const visibleBusinessSubmenus = BUSINESS_SUBMENUS.filter((sub) => {
    if (sub.id === "pembelian") return showPembelianSub;
    if (sub.id === "persediaan") return showPersediaanSub;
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
          <button
            type="button"
            className="nav-link"
            onClick={() => {
              setActiveStudio("business");
              setBusinessSub("ringkasan");
              setMobileOpen(false);
            }}
          >
            <span className="nav-link-inner">
              <Home size={18} aria-hidden />
              <span className="sidebar-label">Beranda</span>
            </span>
          </button>

          {/* 1. Business Studio */}
          <div className="sidebar-group">
            <Link
              href="/"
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
                  window.location.href = "/#intelligence";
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
              {activeStudio === "intelligence" ? (
                <ChevronDown size={15} className="nav-chevron" aria-hidden />
              ) : (
                <ChevronRight size={15} className="nav-chevron" aria-hidden />
              )}
            </button>
            {!isWorksheet && activeStudio === "intelligence" && (
              <div className="sidebar-submenu" role="group" aria-label="Submenu Intelligence Studio">
                {visibleIntelSubmenus.map((sub) => {
                  const Icon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="submenu-link"
                      aria-current={intelSub === sub.id ? "page" : undefined}
                      onClick={() => {
                        setIntelSub(sub.id);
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

          {/* 3. Spreadsheet Studio (aria-label="Lembar kerja" preserved for E2E, visible on all widths) */}
          <div className="sidebar-group">
            <Link
              href="/worksheet"
              aria-label="Lembar kerja"
              aria-current={isWorksheet ? "page" : undefined}
              title="Spreadsheet Studio"
              className={`nav-link ${isWorksheet ? "active-studio" : ""}`}
              onClick={() => setMobileOpen(false)}
            >
              <span className="nav-link-inner">
                <Sheet size={18} aria-hidden />
                <span className="sidebar-label">Spreadsheet Studio</span>
              </span>
              <ChevronRight size={15} className="nav-chevron" aria-hidden />
            </Link>
            {isWorksheet && (
              <div className="sidebar-submenu" role="group" aria-label="Submenu Spreadsheet Studio">
                <Link href="/worksheet" className="submenu-link" aria-current="page">
                  <FileSpreadsheet size={15} aria-hidden />
                  <span>Lembar Kerja</span>
                </Link>
              </div>
            )}
          </div>

          {/* 4. Creative Studio */}
          <div className="sidebar-group">
            <button
              type="button"
              aria-label="Creative Studio"
              aria-current={activeStudio === "creative" ? "page" : undefined}
              className={`nav-link ${activeStudio === "creative" ? "active-studio" : ""}`}
              onClick={() => {
                if (isWorksheet) {
                  window.location.href = "/#creative";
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
          </div>

          {/* 5. Commerce Studio */}
          <div className="sidebar-group">
            <button
              type="button"
              aria-label="Commerce Studio"
              aria-current={activeStudio === "commerce" ? "page" : undefined}
              className={`nav-link ${activeStudio === "commerce" ? "active-studio" : ""}`}
              onClick={() => {
                if (isWorksheet) {
                  window.location.href = "/#commerce";
                  return;
                }
                setActiveStudio("commerce");
                setMobileOpen(false);
              }}
            >
              <span className="nav-link-inner">
                <Store size={18} aria-hidden />
                <span className="sidebar-label">Commerce Studio</span>
              </span>
              {activeStudio === "commerce" ? (
                <ChevronDown size={15} className="nav-chevron" aria-hidden />
              ) : (
                <ChevronRight size={15} className="nav-chevron" aria-hidden />
              )}
            </button>
            {!isWorksheet && activeStudio === "commerce" && (
              <div className="sidebar-submenu" role="group" aria-label="Submenu Commerce Studio">
                {COMMERCE_SUBMENUS.map((sub) => {
                  const Icon = sub.icon;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="submenu-link"
                      aria-current={commerceSub === sub.id ? "page" : undefined}
                      onClick={() => {
                        setCommerceSub(sub.id);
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

          {/* 6. Social Studio */}
          <div className="sidebar-group">
            <button
              type="button"
              aria-label="Social Studio"
              aria-current={activeStudio === "social" ? "page" : undefined}
              className={`nav-link ${activeStudio === "social" ? "active-studio" : ""}`}
              onClick={() => {
                if (isWorksheet) {
                  window.location.href = "/#social";
                  return;
                }
                setActiveStudio("social");
                setMobileOpen(false);
              }}
            >
              <span className="nav-link-inner">
                <Share2 size={18} aria-hidden />
                <span className="sidebar-label">Social Studio</span>
              </span>
              <ChevronRight size={15} className="nav-chevron" aria-hidden />
            </button>
          </div>
        </nav>

        {/* Bottom Sidebar: Pengaturan, Bantuan, Usaha Aktif, Profil */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-footer-btn"
            aria-current={activeStudio === "settings" ? "page" : undefined}
            onClick={() => {
              if (isWorksheet) {
                window.location.href = "/#pengaturan";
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
              aria-label="Cari data, transaksi, atau fitur (Ctrl+K)"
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
                      ? `Memantau ${workspace.name} secara aktual tanpa data simulasi.`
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

        {isOffline && (
          <div role="status" className="px-6 py-2.5 bg-[var(--warning-bg)] border-b border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-medium flex items-center gap-2">
            <WifiOff size={15} aria-hidden />
            <span>Koneksi internet terputus. Perubahan baru memerlukan koneksi ke server lokal.</span>
          </div>
        )}

        <main id="konten" tabIndex={-1} className="studio-main">
          {error && (
            <div className="state-box error" role="alert">
              <p className="text-sm font-medium">{error}</p>
              <button type="button" className="btn-secondary" onClick={() => setRevision((n) => n + 1)}>
                Muat ulang ruang kerja
              </button>
            </div>
          )}

          {/* Create workspace panel preserved on empty or Ringkasan */}
          {!isWorksheet && workspaces && activeStudio === "business" && businessSub === "ringkasan" && (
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

          {isWorksheet && (!worksheetAvailable || workspaces?.length === 0) ? (
            <Panel title={worksheetAvailable ? "Siapkan ruang kerja" : "Gunakan layar yang lebih lebar"}>
              <p className="mb-3 text-sm">
                {worksheetAvailable
                  ? "Buat profil usaha di Business Studio untuk memakai lembar kerja."
                  : "Editor lembar kerja tersedia pada layar dengan lebar minimal 1024 piksel."}
              </p>
              <Link className="text-link" href="/">
                <ArrowLeft size={16} aria-hidden />
                Kembali ke Business Studio
              </Link>
            </Panel>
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
                key={workspace.workspace_id}
                workspace={workspace}
                actorId={session.actor_id}
                userName={displayName}
                token={session.token}
                write={write}
                isWorksheet={isWorksheet}
                activeStudio={activeStudio}
                businessSub={businessSub}
                intelSub={intelSub}
                creativeSub={creativeSub}
                commerceSub={commerceSub}
                aiEnabled={aiEnabled}
                onNavigateSubmenu={(sub) => {
                  setActiveStudio("business");
                  setBusinessSub(sub);
                }}
                onNavigateStudio={(st, sub) => {
                  setActiveStudio(st);
                  if (st === "intelligence" && (sub === "ai-review" || sub === "simulasi" || sub === "benchmark")) {
                    setIntelSub(!aiEnabled && sub === "ai-review" ? "simulasi" : sub);
                  }
                }}
                onProfileSync={(p) => {
                  setActiveProfile(p);
                  if (p) {
                    const allowBuy = p.has_inventory || p.has_raw_materials || p.has_production;
                    const allowStock = p.has_inventory || p.has_raw_materials;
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
                ...INTEL_SUBMENUS.map((s) => ({
                  key: `int-${s.id}`,
                  label: `Intelligence Studio → ${s.label}`,
                  run: () => {
                    setActiveStudio("intelligence");
                    setIntelSub(s.id);
                  },
                })),
                ...CREATIVE_SUBMENUS.map((s) => ({
                  key: `cre-${s.id}`,
                  label: `Creative Studio → ${s.label}`,
                  run: () => {
                    setActiveStudio("creative");
                    setCreativeSub(s.id);
                  },
                })),
                ...COMMERCE_SUBMENUS.map((s) => ({
                  key: `com-${s.id}`,
                  label: `Commerce Studio → ${s.label}`,
                  run: () => {
                    setActiveStudio("commerce");
                    setCommerceSub(s.id);
                  },
                })),
                {
                  key: "soc",
                  label: "Social Studio → Persiapan Konten",
                  run: () => setActiveStudio("social"),
                },
                {
                  key: "wks",
                  label: "Spreadsheet Studio → Lembar Kerja",
                  run: () => {
                    window.location.href = "/worksheet";
                  },
                },
                {
                  key: "set",
                  label: "Pengaturan → Tema & Kapabilitas Usaha",
                  run: () => setActiveStudio("settings"),
                },
                {
                  key: "act-sale",
                  label: "Aksi Cepat → Catat Penjualan",
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub("penjualan");
                  },
                },
                ...(showPembelianSub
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
                {
                  key: "act-add",
                  label: "Aksi Cepat → Tambah Produk / Jasa",
                  run: () => {
                    setActiveStudio("business");
                    setBusinessSub("produk");
                  },
                },
                ...activeOfferings.map((o) => ({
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
  intelSub,
  creativeSub,
  commerceSub,
  aiEnabled = true,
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
  intelSub: "ai-review" | "simulasi" | "benchmark";
  creativeSub: "aset" | "draft";
  commerceSub: "katalog" | "kanal";
  aiEnabled?: boolean;
  onNavigateSubmenu: (sub: BusinessSubmenu) => void;
  onNavigateStudio: (studio: StudioId, sub?: string) => void;
  onProfileSync: (p: WorkspaceProfile | null) => void;
  onOfferingsSync: (items: Offering[]) => void;
  onWorkspaceCreated: () => void;
}) {
  const path = `workspaces/${workspace.workspace_id}`;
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
      isWorksheet ? Promise.resolve(undefined) : api<{ items: Offering[] }>(`${path}/offerings?status=active`, token),
      api<{ report: DailyReport }>(`${path}/reports/daily?date=${encodeURIComponent(date)}`, token),
    ]);

    const secondaryPromise = isWorksheet
      ? Promise.resolve(undefined)
      : Promise.allSettled([
          api<{ items: Offering[] }>(`${path}/offerings?status=archived`, token),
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
  }, [date, path, token, revision, isWorksheet]);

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
    return (
      <Panel title={workspace.name}>
        {report && !error && (
          <p className="mb-3 text-sm" aria-label="Referensi laporan">
            Omzet {idr(report.revenue_idr)} · {report.period.date} ({report.period.timezone}) · Laporan harian
          </p>
        )}
        <Worksheet path={`${path}/workbook`} token={token} />
      </Panel>
    );
  }

  if (activeStudio === "intelligence") {
    return (
      <IntelligenceStudioView
        submenu={intelSub}
        workspace={workspace}
        actorId={actorId}
        token={token}
        offerings={offerings}
        aiEnabled={aiEnabled}
        aiReview={aiReview}
        loadingReview={loadingReview}
        reviewError={reviewError}
        onRunAiReview={runAiReview}
        hasReport={!!report}
      />
    );
  }

  if (activeStudio === "creative") {
    return (
      <CreativeStudioView
        submenu={creativeSub}
        workspace={workspace}
        actorId={actorId}
        token={token}
        offerings={offerings}
        aiEnabled={aiEnabled}
      />
    );
  }

  if (activeStudio === "commerce") {
    return (
      <CommerceStudioView
        submenu={commerceSub}
        workspace={workspace}
        token={token}
        offerings={offerings}
      />
    );
  }

  if (activeStudio === "social") {
    return <SocialStudioView workspace={workspace} token={token} />;
  }

  if (activeStudio === "settings") {
    return (
      <PengaturanView
        workspace={workspace}
        profile={profile}
        token={token}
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
  if (businessSub === "produk") {
    return (
      <ProdukSubmenuView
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
        offerings={offerings}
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
      aiEnabled={aiEnabled}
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
