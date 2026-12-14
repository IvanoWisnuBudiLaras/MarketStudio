"use client";

import type { AiPreferences } from "./intelligence-chat-sse";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  Boxes,
  Calculator,
  Coins,
  HelpCircle,
  LayoutDashboard,
  Menu,
  Moon,
  Package,
  Palette,
  Settings,
  Sheet,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { BantuanGlossaryDrawer, trapTabKey } from "./glossary";
import { BrandLogo } from "./brand-logo";
import { useTheme } from "./theme";
import { NotificationCenter } from "./notifications/NotificationCenter";
import type { AppNotificationItem } from "./notifications/notification-store";
import { AccountWorkspaceSwitcher } from "./shell/AccountWorkspaceSwitcher";
import { HelpCenterView } from "./help/HelpCenterView";
import { OnboardingTour } from "./onboarding/OnboardingTour";

const Worksheet = dynamic(() => import("./worksheet/editor"), {
  ssr: false,
  loading: () => (
    <div className="grid gap-3 p-4" role="status" aria-label="Memuat lembar kerja">
      <div className="skeleton h-8 w-56" />
      <div className="skeleton h-[60vh] w-full" />
    </div>
  ),
});

type SessionState = { token: string; actor_id: string; full_name?: string };

const CREATIVE_SUBMENUS: { id: "aset" | "draft"; label: string }[] = [
  { id: "aset", label: "Aset Visual" },
  { id: "draft", label: "Draft Poster & Copy" },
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
    if (!session || window.location.pathname === "/admin") return;
    let active = true;
    api<{ item: { global_role?: string } }>("auth/session", session.token)
      .then((response) => {
        if (!active) return;
        if (response.item.global_role === "SUPER_ADMIN") {
          window.location.replace("/admin");
        } else if (["/login", "/register"].includes(window.location.pathname)) {
          window.location.replace("/app");
        }
      })
      .catch(() => {
        if (active && ["/login", "/register"].includes(window.location.pathname)) {
          window.location.replace("/app");
        }
      });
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
  const [activeBatches, setActiveBatches] = useState<InventoryBatch[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  const [activeStudio, setActiveStudio] = useState<StudioId>(isWorksheet ? "worksheet" : "business");
  const [businessSub, setBusinessSub] = useState<BusinessSubmenu>("ringkasan");
  const [creativeSub] = useState<"aset" | "draft">("draft");
  const [helpOpen, setHelpOpen] = useState(false);
  const [tourForceOpen, setTourForceOpen] = useState(false);

  const sidebarRef = useRef<HTMLElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement>(null);
  const helpTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setActiveProfile(null);
    setActiveOfferings([]);
    setActiveBatches([]);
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
    if ((businessSub === "produk" && !productAccess) || (businessSub === "pembelian" && !purchaseAccess) || (businessSub === "persediaan" && !inventoryAccess)) {
      setBusinessSub("ringkasan");
    }
  }, [workspaceCapabilities, businessSub]);

  useEffect(() => {
    if (workspaceCapabilities && !workspaceCapabilities["creative.read"] && activeStudio === "creative") {
      setActiveStudio("business");
    }
  }, [workspaceCapabilities, activeStudio]);

  const closeMobileDrawer = useCallback(() => {
    setMobileOpen(false);
    mobileMenuBtnRef.current?.focus();
  }, []);

  useEffect(() => {
    if (mobileOpen) mobileCloseBtnRef.current?.focus();
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onTrapKey = (e: KeyboardEvent) => trapTabKey(e, sidebarRef.current);
    window.addEventListener("keydown", onTrapKey);
    return () => window.removeEventListener("keydown", onTrapKey);
  }, [mobileOpen]);

  useEffect(() => {
    let mounted = true;
    if (!isWorksheet && typeof window !== "undefined") {
      const h = window.location.hash.replace("#", "").toLowerCase();
      if (h === "intelligence") setActiveStudio("intelligence");
      else if (h === "creative") setActiveStudio("creative");
      else if (h === "pengaturan") setActiveStudio("settings");
      else if (h === "bantuan") setActiveStudio("help");
      else if (h === "produk") { setActiveStudio("business"); setBusinessSub("produk"); }
    }
    const updateOnline = () => setIsOffline(!navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen((was) => {
          if (was) mobileMenuBtnRef.current?.focus();
          return false;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);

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
        if (res.item.global_role === "SUPER_ADMIN" && window.location.pathname !== "/admin") {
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
    window.location.replace("/login");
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
      const result = await api(path, session.token, body, key);
      sessionStorage.removeItem(scope);
      return result;
    } catch (failure: unknown) {
      const status = (failure as { status?: number })?.status;
      if (status && status < 500 && status !== 401 && status !== 403) {
        sessionStorage.removeItem(scope);
      }
      throw failure;
    }
  }

  const workspace = workspaces?.find((item) => item.workspace_id === selected);

  const notifications = useMemo<AppNotificationItem[]>(() => {
    const items: AppNotificationItem[] = [];
    if (!workspace) {
      items.push({
        id: "no-workspace",
        category: "sistem",
        severity: "info",
        title: "Belum ada profil usaha aktif",
        body: "Lengkapi profil usaha terlebih dahulu agar pencatatan produk dan transaksi aktif.",
        actionLabel: "Buat Profil Usaha",
        onAction: () => {
          if (isWorksheet) window.location.href = "/app#pengaturan";
          else setActiveStudio("settings");
        },
      });
      return items;
    }

    if (workspace.is_demo) {
      items.push({
        id: `demo-${workspace.workspace_id}`,
        category: "sistem",
        severity: "warn",
        title: `Ruang kerja simulasi: ${workspace.name}`,
        body: "Data pada workspace ini bersifat contoh/simulasi, bukan transaksi produksi nyata.",
      });
    }

    if (isOffline) {
      items.push({
        id: "offline-status",
        category: "sistem",
        severity: "danger",
        title: "Koneksi internet terputus",
        body: "Perubahan data usaha membutuhkan koneksi aktif ke server.",
      });
    }

    const unassessed = activeOfferings.filter((o) => !o.is_archived && o.unit_cost_idr === null && o.cost_status !== "restricted");
    if (unassessed.length > 0) {
      items.push({
        id: `unassessed-${workspace.workspace_id}-${unassessed.length}`,
        category: "operasional",
        severity: "info",
        title: `${unassessed.length} produk belum memiliki biaya modal`,
        body: `Catat pembelian atau biaya jasa agar margin ${unassessed[0]?.name ?? "produk"} dapat dihitung otomatis.`,
        actionLabel: "Lihat Katalog",
        onAction: () => {
          if (isWorksheet) window.location.href = "/app#produk";
          else {
            setActiveStudio("business");
            setBusinessSub("produk");
          }
        },
      });
    }

    const lowMargin = activeOfferings.filter((o) => !o.is_archived && typeof o.margin_pct === "number" && o.margin_pct < 15);
    if (lowMargin.length > 0) {
      items.push({
        id: `low-margin-${workspace.workspace_id}-${lowMargin.length}`,
        category: "operasional",
        severity: "warn",
        title: `${lowMargin.length} produk memiliki margin di bawah 15%`,
        body: "Tinjau harga jual atau biaya satuan agar keuntungan per unit tetap sehat.",
        actionLabel: "Tinjau Harga",
        onAction: () => {
          if (isWorksheet) window.location.href = "/app#produk";
          else {
            setActiveStudio("business");
            setBusinessSub("produk");
          }
        },
      });
    }

    const expiringBatches = activeBatches.filter(
      (b) => Number(b.qty_remaining) > 0 && (b.expiry_status === "expired" || b.expiry_status === "expiring_soon"),
    );
    if (expiringBatches.length > 0) {
      items.push({
        id: `fefo-${workspace.workspace_id}-${expiringBatches.length}`,
        category: "operasional",
        severity: "danger",
        title: `${expiringBatches.length} batch persediaan mendekati kedaluwarsa`,
        body: "Prioritaskan penjualan atau penyesuaian stok batch terdekat (FEFO).",
        actionLabel: "Buka Persediaan",
        onAction: () => {
          if (isWorksheet) window.location.href = "/app";
          else {
            setActiveStudio("business");
            setBusinessSub("persediaan");
          }
        },
      });
    }

    if (items.length === 0) {
      items.push({
        id: `ready-${workspace.workspace_id}`,
        category: "sistem",
        severity: "info",
        title: `Memantau ${workspace.name}`,
        body: "Tidak ada peringatan persediaan atau biaya modal yang mendesak saat ini.",
      });
    }

    return items;
  }, [workspace, isOffline, activeOfferings, activeBatches, isWorksheet]);

  function navigateBusiness(sub: BusinessSubmenu) {
    if (isWorksheet) {
      window.location.href = sub === "produk" ? "/app#produk" : "/app";
      return;
    }
    setActiveStudio("business");
    setBusinessSub(sub);
    setMobileOpen(false);
  }

  function navigateStudio(st: StudioId) {
    if (isWorksheet && st !== "worksheet") {
      const hash = st === "intelligence" ? "#intelligence" : st === "creative" ? "#creative" : st === "settings" ? "#pengaturan" : st === "help" ? "#bantuan" : "";
      window.location.href = `/app${hash}`;
      return;
    }
    setActiveStudio(st);
    setMobileOpen(false);
  }

  function getOrientationContext(): [string, string] {
    if (isWorksheet || activeStudio === "worksheet") return ["Ruang Kerja", "Spreadsheet"];
    if (activeStudio === "intelligence") return ["Ruang Kerja", "Asisten AI"];
    if (activeStudio === "creative") return ["Ruang Kerja", "Desain & Promosi"];
    if (activeStudio === "settings") return ["Lainnya", "Pengaturan"];
    if (activeStudio === "help") return ["Lainnya", "Pusat Bantuan"];
    switch (businessSub) {
      case "produk": return ["Operasional", "Produk & Jasa"];
      case "pembelian": return ["Operasional", "Pembelian"];
      case "penjualan": return ["Operasional", "Penjualan"];
      case "persediaan": return ["Operasional", "Persediaan"];
      case "keuangan": return ["Keuangan & Analisis", "Keuangan & Laporan"];
      case "simulasi":
      case "benchmark":
        return ["Keuangan & Analisis", "HPP & BEP"];
      default:
        return ["Menu Utama", "Ringkasan Usaha"];
    }
  }

  if (!ready) {
    return (
      <main className="auth-overlay">
        <div className="grid gap-3 w-72" role="status" aria-label="Memuat ruang kerja">
          <div className="skeleton h-6 w-40 mx-auto" />
          <div className="skeleton h-3 w-56 mx-auto" />
        </div>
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
  const canProduk = workspaceCapabilities ? workspaceCapabilities["products.read"] === true || workspaceCapabilities["products.write"] === true : true;
  const canPembelian = workspaceCapabilities
    ? showPembelianSub && workspaceCapabilities["products.read"] === true && workspaceCapabilities["transactions.create"] === true && workspaceCapabilities["inventory.write"] === true
    : showPembelianSub;
  const canPersediaan = workspaceCapabilities
    ? showPersediaanSub && workspaceCapabilities["products.read"] === true && workspaceCapabilities["inventory.read"] === true && workspaceCapabilities["finance.read"] === true
    : showPersediaanSub;
  const canSpreadsheet = workspaceCapabilities?.["spreadsheet.read"] !== false;
  const canCreative = workspaceCapabilities?.["creative.read"] === true;

  const [crumbGroup, crumbPage] = getOrientationContext();
  const displayName = session.full_name || session.actor_id;

  return (
    <div className="app-shell ms-grouped-shell" data-mobile-open={mobileOpen}>
      <a className="skip-link" href="#konten">
        Lewati ke konten
      </a>
      <div className="sidebar-backdrop" onClick={closeMobileDrawer} aria-hidden="true" />

      <aside ref={sidebarRef} className="sidebar" aria-label="Navigasi utama">
        <div className="sidebar-header">
          <Link href="/app" className="sidebar-brand no-underline" onClick={() => !isWorksheet && navigateBusiness("ringkasan")}>
            <BrandLogo size={30} variant="dark" />
            <span className="font-bold text-base tracking-tight text-[var(--sidebar-fg)] truncate">
              MarketStudio
            </span>
          </Link>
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

        <nav className="ms-nav-groups" aria-label="Menu utama aplikasi">
          <div className="ms-nav-group">
            <div className="ms-nav-label">Menu Utama</div>
            <button
              type="button"
              data-tour="nav-ringkasan"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "business" && businessSub === "ringkasan" ? "page" : undefined}
              onClick={() => navigateBusiness("ringkasan")}
            >
              <LayoutDashboard size={17} aria-hidden />
              <span>Ringkasan Usaha</span>
            </button>
          </div>

          <div className="ms-nav-group">
            <div className="ms-nav-label">Operasional</div>
            {canProduk && (
              <button
                type="button"
                data-tour="nav-produk"
                className="ms-nav-link"
                aria-current={!isWorksheet && activeStudio === "business" && businessSub === "produk" ? "page" : undefined}
                onClick={() => navigateBusiness("produk")}
              >
                <Package size={17} aria-hidden />
                <span>Produk &amp; Jasa</span>
              </button>
            )}
            {canPembelian && (
              <button
                type="button"
                data-tour="nav-pembelian"
                className="ms-nav-link"
                aria-current={!isWorksheet && activeStudio === "business" && businessSub === "pembelian" ? "page" : undefined}
                onClick={() => navigateBusiness("pembelian")}
              >
                <ShoppingCart size={17} aria-hidden />
                <span>Pembelian</span>
              </button>
            )}
            <button
              type="button"
              data-tour="nav-penjualan"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "business" && businessSub === "penjualan" ? "page" : undefined}
              onClick={() => navigateBusiness("penjualan")}
            >
              <ShoppingBag size={17} aria-hidden />
              <span>Penjualan</span>
            </button>
            {canPersediaan && (
              <button
                type="button"
                className="ms-nav-link"
                aria-current={!isWorksheet && activeStudio === "business" && businessSub === "persediaan" ? "page" : undefined}
                onClick={() => navigateBusiness("persediaan")}
              >
                <Boxes size={17} aria-hidden />
                <span>Persediaan</span>
              </button>
            )}
          </div>

          <div className="ms-nav-group">
            <div className="ms-nav-label">Keuangan &amp; Analisis</div>
            <button
              type="button"
              data-tour="nav-keuangan"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "business" && businessSub === "keuangan" ? "page" : undefined}
              onClick={() => navigateBusiness("keuangan")}
            >
              <Coins size={17} aria-hidden />
              <span>Keuangan &amp; Laporan</span>
            </button>
            <button
              type="button"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "business" && (businessSub === "simulasi" || businessSub === "benchmark") ? "page" : undefined}
              onClick={() => navigateBusiness("simulasi")}
            >
              <Calculator size={17} aria-hidden />
              <span>HPP &amp; BEP</span>
            </button>
          </div>

          <div className="ms-nav-group">
            <div className="ms-nav-label">Ruang Kerja</div>
            {canSpreadsheet && (
              <Link
                href="/worksheet"
                data-tour="nav-spreadsheet"
                className="ms-nav-link"
                aria-current={isWorksheet ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <Sheet size={17} aria-hidden />
                <span>Spreadsheet</span>
              </Link>
            )}
            <button
              type="button"
              data-tour="nav-ai"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "intelligence" ? "page" : undefined}
              onClick={() => navigateStudio("intelligence")}
            >
              <Sparkles size={17} aria-hidden />
              <span>Asisten AI</span>
            </button>
            {canCreative && (
              <button
                type="button"
                className="ms-nav-link"
                aria-current={!isWorksheet && activeStudio === "creative" ? "page" : undefined}
                onClick={() => navigateStudio("creative")}
              >
                <Palette size={17} aria-hidden />
                <span>Desain &amp; Promosi</span>
              </button>
            )}
          </div>

          <div className="ms-nav-group mt-auto pt-2 border-t border-[var(--sidebar-border)]">
            <div className="ms-nav-label">Lainnya</div>
            <button
              type="button"
              data-tour="nav-pengaturan"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "settings" ? "page" : undefined}
              onClick={() => navigateStudio("settings")}
            >
              <Settings size={17} aria-hidden />
              <span>Pengaturan</span>
            </button>
            <button
              type="button"
              data-tour="nav-bantuan"
              className="ms-nav-link"
              aria-current={!isWorksheet && activeStudio === "help" ? "page" : undefined}
              onClick={() => navigateStudio("help")}
            >
              <HelpCircle size={17} aria-hidden />
              <span>Pusat Bantuan</span>
            </button>
          </div>
        </nav>
      </aside>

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
            <nav aria-label="Orientasi halaman" className="topbar-breadcrumb">
              <span className="hidden sm:inline text-[var(--text-muted)] font-medium">{crumbGroup}</span>
              <span className="hidden sm:inline topbar-breadcrumb-sep">/</span>
              <span className="truncate">{crumbPage}</span>
            </nav>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="icon-btn"
              aria-label={resolvedMode === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap"}
              title={resolvedMode === "dark" ? "Mode Terang" : "Mode Gelap"}
              onClick={() => setMode(resolvedMode === "dark" ? "light" : "dark")}
            >
              {resolvedMode === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
            </button>

            <NotificationCenter
              items={notifications}
              scopeKey={`${session.actor_id}:${selected || "default"}`}
              label="Notifikasi Usaha"
            />

            <AccountWorkspaceSwitcher
              actorId={session.actor_id}
              displayName={displayName}
              workspaces={workspaces ?? []}
              activeWorkspace={workspace}
              onSelectWorkspace={(wsId) => {
                setSelected(wsId);
                sessionStorage.setItem(`marketstudio.workspace:${session.actor_id}`, wsId);
              }}
              onOpenSettings={() => navigateStudio("settings")}
              onAddWorkspace={() => navigateStudio("settings")}
              onSignOut={signOut}
            />
          </div>
        </header>

        {workspace?.is_demo && (
          <div role="status" className="px-6 py-2 bg-[var(--warning-bg)] border-b border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-semibold">
            DATA SIMULASI — Ruang kerja contoh untuk pengenalan aplikasi
          </div>
        )}

        {isOffline && (
          <div role="status" className="px-6 py-2 bg-[var(--warning-bg)] border-b border-[var(--warning-border)] text-[var(--warning-text)] text-xs font-medium flex items-center gap-2">
            <WifiOff size={15} aria-hidden />
            <span>Koneksi internet terputus. Perubahan baru memerlukan koneksi ke server.</span>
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

          {!isWorksheet && workspaces && workspaces.length === 0 && (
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

          {workspace && scopedAccess?.error && activeStudio !== "settings" && activeStudio !== "help" ? (
            <Panel title="Izin ruang kerja gagal dimuat">
              <p role="alert">{scopedAccess.error}</p>
              <button type="button" onClick={() => setAccessAttempt((attempt) => attempt + 1)}>Coba lagi</button>
            </Panel>
          ) : isWorksheet && workspaces?.length === 0 ? (
            <Panel title="Siapkan ruang kerja">
              <p className="mb-3 text-sm">Buat profil usaha di Ringkasan Usaha untuk memakai lembar kerja.</p>
              <Link className="text-link" href="/app">
                <ArrowLeft size={16} aria-hidden />
                Kembali ke Ruang Kerja
              </Link>
            </Panel>
          ) : isWorksheet && workspace && !workspaceCapabilities ? (
            <div className="grid gap-3 p-4" role="status" aria-label="Memeriksa akses lembar kerja">
              <div className="skeleton h-6 w-48" />
              <div className="skeleton h-[50vh] w-full" />
            </div>
          ) : isWorksheet && workspace && !workspaceCapabilities?.["spreadsheet.read"] ? (
            <Panel title="Akses lembar kerja tidak tersedia"><p role="status">Akun ini tidak memiliki akses ke lembar kerja.</p></Panel>
          ) : activeStudio === "help" ? (
            <HelpCenterView onReplayTour={() => setTourForceOpen(true)} onOpenGlossaryDrawer={() => setHelpOpen(true)} />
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
                onBatchesSync={setActiveBatches}
                onWorkspaceCreated={() => setRevision((n) => n + 1)}
                onOpenGlossaryDrawer={() => setHelpOpen(true)}
                onReplayTour={() => setTourForceOpen(true)}
              />
            )
          )}
        </main>
      </div>

      <BantuanGlossaryDrawer open={helpOpen} onClose={() => setHelpOpen(false)} triggerRef={helpTriggerRef} />
      <OnboardingTour actorId={session.actor_id} forceOpen={tourForceOpen} onClose={() => setTourForceOpen(false)} />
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
  onBatchesSync,
  onWorkspaceCreated,
  onOpenGlossaryDrawer,
  onReplayTour,
}: {
  workspace: Workspace;
  actorId: string;
  userName: string;
  token: string;
  write: (path: string, body: object) => Promise<unknown>;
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
  onBatchesSync: (items: InventoryBatch[]) => void;
  onWorkspaceCreated: () => void;
  onOpenGlossaryDrawer: () => void;
  onReplayTour: () => void;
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
      // Preferences are optional.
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
  const [catalogError, setCatalogError] = useState("");
  const [profileError, setProfileError] = useState("");
  const [batchesError, setBatchesError] = useState("");
  const secondaryError = [catalogError, profileError, batchesError].filter(Boolean).join(" ");
  const canReadBatches = canReadProducts
    && capabilities?.["inventory.read"] === true
    && capabilities?.["finance.read"] === true;
  const [rangeError, setRangeError] = useState("");
  const [revision, setRevision] = useState(0);
  const [reportAttempt, setReportAttempt] = useState(0);
  const [rangeAttempt, setRangeAttempt] = useState(0);
  const retryReport = () => setReportAttempt((attempt) => attempt + 1);
  const retryRange = () => setRangeAttempt((attempt) => attempt + 1);
  const [aiReview, setAiReview] = useState<AIReviewItem>();
  const [loadingReview, setLoadingReview] = useState(false);
  const [reviewError, setReviewError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setAiReview(undefined);
    setReviewError("");
    setError("");
    setReport(undefined);
    setLoadingReport(true);

    api<{ report: DailyReport }>(
      `${path}/reports/daily?date=${encodeURIComponent(date)}`,
      token, undefined, undefined, "GET", { signal },
    )
      .then(({ report }) => {
        if (!signal.aborted) setReport(report);
      })
      .catch((failure) => {
        if (!signal.aborted) setError(formatUserError(failure, "Laporan harian gagal dimuat."));
      })
      .finally(() => {
        if (!signal.aborted) setLoadingReport(false);
      });

    return () => controller.abort();
  }, [date, path, token, revision, reportAttempt]);

  useEffect(() => {
    setCatalogError("");
    if (isWorksheet) return;
    if (!canReadProducts) {
      setOfferings([]);
      setArchivedOfferings([]);
      onOfferingsSync([]);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;

    api<{ items: Offering[] }>(`${path}/offerings?status=active`, token, undefined, undefined, "GET", { signal })
      .then(({ items }) => {
        if (signal.aborted) return;
        setOfferings(items);
        onOfferingsSync(items);
      })
      .catch(() => {
        if (signal.aborted) return;
        setCatalogError((prev) => [prev, "Katalog produk gagal dimuat."].filter(Boolean).join(" "));
      });

    api<{ items: Offering[] }>(`${path}/offerings?status=archived`, token, undefined, undefined, "GET", { signal })
      .then(({ items }) => {
        if (!signal.aborted) setArchivedOfferings(items);
      })
      .catch(() => {
        if (signal.aborted) return;
        setCatalogError((prev) => [prev, "Arsip produk gagal dimuat."].filter(Boolean).join(" "));
      });

    return () => controller.abort();
  }, [path, token, revision, isWorksheet, canReadProducts]);

  useEffect(() => {
    setProfileError("");
    if (isWorksheet) return;
    const controller = new AbortController();
    const { signal } = controller;
    api<{ item: WorkspaceProfile }>(`${path}/profile`, token, undefined, undefined, "GET", { signal })
      .then(({ item }) => {
        if (signal.aborted) return;
        setProfile(item);
        onProfileSync(item);
      })
      .catch(() => {
        if (!signal.aborted) setProfileError("Profil kapabilitas gagal dimuat.");
      });

    return () => controller.abort();
  }, [path, token, revision, isWorksheet]);

  useEffect(() => {
    setBatchesError("");
    if (isWorksheet) return;
    if (!canReadBatches) {
      setBatches([]);
      onBatchesSync([]);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    api<{ items: InventoryBatch[] }>(`${path}/inventory/batches`, token, undefined, undefined, "GET", { signal })
      .then(({ items }) => {
        if (signal.aborted) return;
        setBatches(items);
        onBatchesSync(items);
      })
      .catch(() => {
        if (!signal.aborted) setBatchesError("Batch FEFO gagal dimuat.");
      });

    return () => controller.abort();
  }, [path, token, revision, isWorksheet, canReadBatches]);

  useEffect(() => {
    if (isWorksheet) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRangeReport(undefined);
    setRangeError("");
    setLoadingRange(true);
    api<{ item: RangeReport }>(
      `${path}/reports/range?end_date=${encodeURIComponent(date)}&days=${rangeDays}`,
      token, undefined, undefined, "GET", { signal },
    )
      .then(({ item }) => {
        if (!signal.aborted) setRangeReport(item);
      })
      .catch((failure) => {
        if (!signal.aborted) setRangeError(formatUserError(failure, "Grafik periode gagal dimuat."));
      })
      .finally(() => {
        if (!signal.aborted) setLoadingRange(false);
      });
    return () => controller.abort();
  }, [date, rangeDays, path, token, revision, isWorksheet, rangeAttempt]);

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

  async function save(endpoint: string, body: object): Promise<unknown> {
    const res = await write(`${path}/${endpoint}`, body);
    setRevision((n) => n + 1);
    return res;
  }

  if (isWorksheet) {
    const reportSummary =
      report && !error
        ? `Omzet ${idr(report.revenue_idr)} · ${report.period.date} (${report.period.timezone}) · Laporan harian`
        : undefined;
    return <Worksheet path={`${path}/workbook`} token={token} reportSummary={reportSummary} actorId={actorId} />;
  }

  if (activeStudio === "intelligence") {
    return (
      <div className="grid gap-3">
        {chatAllowed && consentControl}
        {(!chatAllowed || aiEnabled || aiConsent) && (
          <IntelligenceStudioView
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
          />
        )}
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
        actorId={actorId}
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

  if (activeStudio === "help") {
    return <HelpCenterView onReplayTour={onReplayTour} onOpenGlossaryDrawer={onOpenGlossaryDrawer} />;
  }

  if (businessSub === "simulasi" || businessSub === "benchmark") {
    return (
      <IntelligenceStudioView
        submenu={businessSub}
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

  if (businessSub === "produk") {
    return (
      <ProdukSubmenuView
        canRead={canReadProducts}
        canWrite={canWriteProducts}
        offerings={offerings}
        archivedOfferings={archivedOfferings}
        profile={profile}
        workspaceId={workspace.workspace_id}
        actorId={actorId}
        token={token}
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
        onRetryReport={retryReport}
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
        onRetryReport={retryReport}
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
        onRetryReport={retryReport}
      />
    );
  }
  if (businessSub === "keuangan") {
    return (
      <KeuanganSubmenuView
        report={report}
        loadingReport={loadingReport}
        reportError={error}
        onRetryReport={retryReport}
        rangeReport={rangeReport}
        loadingRange={loadingRange}
        rangeError={rangeError}
        onRetryRange={retryRange}
        rangeDays={rangeDays}
        onRangeDaysChange={setRangeDays}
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
        onRefresh={() => setRevision((n) => n + 1)}
        onRetryReport={retryReport}
        onRetryRange={retryRange}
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
