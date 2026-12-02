"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calculator,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FileSpreadsheet,
  Globe,
  HelpCircle,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Scale,
  Search,
  Settings,
  Share2,
  Sheet,
  ShoppingCart,
  Sparkles,
  Store,
  Sun,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  formatUnifiedError,
  idr,
  type AIReviewItem,
  type BatchItem,
  type DailyReport,
  type Offering,
  type PurchaseRecord,
  type RangeReport,
  type SaleRecord,
  type StockMovementItem,
  type Workspace,
  type WorkspaceProfile,
} from "./client";
import { AuthOnboardingModal } from "./auth-onboarding";
import { BusinessStudioView, type BusinessSubmenu } from "./components/business-views";
import { GlossaryModal } from "./components/help-glossary";
import {
  CommandPaletteModal,
  OfferingModal,
  PricingModal,
  PurchaseModal,
  SaleModal,
  type QuickCommandItem,
} from "./components/modals";
import {
  BerandaView,
  CommerceStudioView,
  CreativeStudioView,
  IntelligenceStudioView,
  SettingsModal,
  SocialStudioView,
  type IntelligenceSubmenu,
} from "./components/other-studios";
import { Panel } from "./panel";
import {
  applyThemeToDocument,
  loadSavedTheme,
  MODE_STORAGE_KEY,
  PRESET_STORAGE_KEY,
  type ThemeMode,
  type ThemePreset,
} from "./theme";

const Worksheet = dynamic(() => import("./worksheet/editor"), {
  ssr: false,
  loading: () => <p role="status">Memuat editor…</p>,
});
const worksheetMedia = "(min-width: 1024px)";

type ActiveStudio = "beranda" | "business" | "intelligence" | "spreadsheet" | "creative" | "commerce" | "social";

function InlineWorkspaceForm({
  label,
  onSubmit,
  children,
}: {
  label: string;
  onSubmit: (data: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    const form = event.currentTarget;
    try {
      await onSubmit(new FormData(form));
      form.reset();
      setMessage("Tersimpan.");
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <fieldset className="grid gap-3" disabled={busy}>
        {children}
        <button className="btn-primary justify-self-start" disabled={busy}>
          {busy ? "Memproses…" : label}
          <ArrowRight size={16} aria-hidden />
        </button>
      </fieldset>
      {error && (
        <p className="ms-alert ms-alert-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="ms-alert ms-alert-success" role="status">
          {message}
        </p>
      )}
    </form>
  );
}

export default function Studio({ destination }: { destination: "business" | "worksheet" }) {
  const isWorksheet = destination === "worksheet";
  const [session, setSession] = useState<{ token: string; actor_id: string; full_name?: string }>();
  const [ready, setReady] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [worksheetAvailable, setWorksheetAvailable] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  const [preset, setPreset] = useState<ThemePreset>("ocean-teal");
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");

  const [activeStudio, setActiveStudio] = useState<ActiveStudio>(isWorksheet ? "spreadsheet" : "business");
  const [businessSubmenu, setBusinessSubmenu] = useState<BusinessSubmenu>("ringkasan");
  const [intelSubmenu, setIntelSubmenu] = useState<IntelligenceSubmenu>("ai-review");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Theme initialization & system listener
  useEffect(() => {
    const saved = loadSavedTheme();
    setPreset(saved.preset);
    setThemeMode(saved.mode);
    applyThemeToDocument(saved.preset, saved.mode);

    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onSysChange = () => {
      if (saved.mode === "system") applyThemeToDocument(saved.preset, "system");
    };
    media?.addEventListener("change", onSysChange);
    return () => media?.removeEventListener("change", onSysChange);
  }, []);

  function updateTheme(nextPreset: ThemePreset, nextMode: ThemeMode) {
    setPreset(nextPreset);
    setThemeMode(nextMode);
    localStorage.setItem(PRESET_STORAGE_KEY, nextPreset);
    localStorage.setItem(MODE_STORAGE_KEY, nextMode);
    applyThemeToDocument(nextPreset, nextMode);
  }

  // Session hydration (sessionStorage -> localStorage -> HttpOnly cookie /api/auth/me)
  useEffect(() => {
    let mounted = true;
    setCollapsed(sessionStorage.getItem("marketstudio.sidebar") === "collapsed");
    setIsOnline(navigator.onLine);

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const media = window.matchMedia(worksheetMedia);
    const updateMedia = () => setWorksheetAvailable(media.matches);
    updateMedia();
    media.addEventListener("change", updateMedia);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    async function hydrate() {
      const stored =
        sessionStorage.getItem("marketstudio.session") ?? localStorage.getItem("marketstudio.session");
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as { token: string; actor_id: string; full_name?: string };
          sessionStorage.setItem("marketstudio.session", JSON.stringify(parsed));
          if (mounted) {
            setSession(parsed);
            setReady(true);
          }
          return;
        } catch {
          // ignore malformed storage
        }
      }

      // Attempt HttpOnly cookie session hydration
      try {
        const me = await api<{ item: { user_id: string; full_name: string } }>("auth/me", "__cookie__");
        const cookieSession = {
          token: "__cookie__",
          actor_id: me.item.user_id,
          full_name: me.item.full_name,
        };
        sessionStorage.setItem("marketstudio.session", JSON.stringify(cookieSession));
        if (mounted) setSession(cookieSession);
      } catch {
        // No active cookie session
      } finally {
        if (mounted) setReady(true);
      }
    }

    hydrate();

    return () => {
      mounted = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("keydown", onKeyDown);
      media.removeEventListener("change", updateMedia);
    };
  }, []);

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
        if (failure instanceof ApiError && failure.status === 401) signOut();
        setError(formatUnifiedError(failure, "Ruang kerja gagal dimuat."));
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
      );
    }
    const key = pending?.key ?? crypto.randomUUID();
    sessionStorage.setItem(scope, JSON.stringify({ serialized, key }));
    try {
      await api(path, session.token, body, key);
      sessionStorage.removeItem(scope);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status < 500 && failure.status !== 401 && failure.status !== 403) {
        sessionStorage.removeItem(scope);
      }
      throw failure;
    }
  }

  const workspace = workspaces?.find((item) => item.workspace_id === selected);

  if (!ready) {
    return (
      <main className="auth-overlay">
        <div className="grid gap-3 w-72 text-center" role="status">
          <div className="skeleton-line h-10 w-10 rounded-xl mx-auto" />
          <div className="skeleton-line h-4 w-48 mx-auto" />
          <span className="text-xs text-[var(--muted)]">Memuat sesi MarketStudio…</span>
        </div>
      </main>
    );
  }

  if (!session) {
    return (
      <AuthOnboardingModal
        onAuthenticated={(newSession) => {
          setSession(newSession);
          setRevision((n) => n + 1);
        }}
      />
    );
  }

  const displayName = session.full_name || session.actor_id;
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "MS";

  const studioLabels: Record<ActiveStudio, string> = {
    beranda: "Beranda",
    business: "Business Studio",
    intelligence: "Intelligence Studio",
    spreadsheet: "Spreadsheet Studio",
    creative: "Creative Studio",
    commerce: "Commerce Studio",
    social: "Social Studio",
  };
  const businessSubLabels: Record<BusinessSubmenu, string> = {
    ringkasan: "Ringkasan",
    produk: "Produk & Jasa",
    pembelian: "Pembelian",
    penjualan: "Penjualan",
    persediaan: "Persediaan (FEFO)",
    keuangan: "Keuangan",
  };
  const intelSubLabels: Record<IntelligenceSubmenu, string> = {
    "ai-review": "AI Business Review",
    simulasi: "Simulasi Harga & BEP",
    benchmark: "Pembanding Pasar",
  };
  const activeSubLabel =
    activeStudio === "business"
      ? businessSubLabels[businessSubmenu]
      : activeStudio === "intelligence"
      ? intelSubLabels[intelSubmenu]
      : activeStudio === "spreadsheet"
      ? "Lembar Kerja"
      : activeStudio === "creative"
      ? "Draft Poster"
      : activeStudio === "commerce"
      ? "Katalog Publik"
      : activeStudio === "social"
      ? "Draf Kampanye"
      : "Ringkasan Kesiapan";

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <a className="skip-link" href="#konten">
        Lewati ke konten
      </a>

      {mobileNavOpen && (
        <div
          className="mobile-drawer-backdrop lg:hidden"
          role="presentation"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside className={`sidebar ${mobileNavOpen ? "drawer-open" : ""}`} aria-label="Navigasi utama">
        {/* Sidebar Header: Brand + Collapse */}
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 border border-white/15">
                <Image
                  src="/marketstudio-mark.png"
                  width={32}
                  height={32}
                  alt="MarketStudio"
                  className="w-full h-full object-cover"
                  priority
                />
              </div>
              <span className="sidebar-label font-bold text-[15px] tracking-tight text-white truncate">
                MarketStudio
              </span>
            </div>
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
            {collapsed ? <PanelLeftOpen size={17} aria-hidden /> : <PanelLeftClose size={17} aria-hidden />}
          </button>

          <button
            type="button"
            className="sidebar-toggle sidebar-toggle-mobile"
            aria-label="Tutup menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {/* Contextual Nested Navigation (active studio submenu only!) */}
        <nav className="sidebar-nav" aria-label="Navigasi studio">
          {/* Beranda */}
          <button
            type="button"
            className="nav-link"
            aria-current={activeStudio === "beranda" && !isWorksheet ? "page" : undefined}
            onClick={() => {
              setActiveStudio("beranda");
              setMobileNavOpen(false);
            }}
          >
            <Home size={18} aria-hidden />
            <span className="sidebar-label">Beranda</span>
          </button>

          {/* Business Studio (Nested 6 Submenus when active) */}
          <div className="nav-group">
            {isWorksheet ? (
              <Link
                href="/"
                aria-label="Business Studio"
                className="nav-link"
                onClick={() => setMobileNavOpen(false)}
              >
                <Briefcase size={18} aria-hidden />
                <span className="sidebar-label flex-1 text-left">Business Studio</span>
                <ChevronRight size={15} className="sidebar-label opacity-70" aria-hidden />
              </Link>
            ) : (
              <button
                type="button"
                aria-label="Business Studio"
                aria-current={activeStudio === "business" ? "page" : undefined}
                aria-expanded={activeStudio === "business"}
                className="nav-link"
                onClick={() => {
                  setActiveStudio("business");
                  setMobileNavOpen(false);
                }}
              >
                <Briefcase size={18} aria-hidden />
                <span className="sidebar-label flex-1 text-left">Business Studio</span>
                {activeStudio === "business" ? (
                  <ChevronDown size={15} className="sidebar-label opacity-80" aria-hidden />
                ) : (
                  <ChevronRight size={15} className="sidebar-label opacity-70" aria-hidden />
                )}
              </button>
            )}

            {!isWorksheet && activeStudio === "business" && !collapsed && (
              <div className="nav-submenu" role="group" aria-label="Submenu Business Studio">
                {(
                  [
                    ["ringkasan", "Ringkasan", BarChart3],
                    ["produk", "Produk & Jasa", Package],
                    ["pembelian", "Pembelian", ShoppingCart],
                    ["penjualan", "Penjualan", Receipt],
                    ["persediaan", "Persediaan", Layers],
                    ["keuangan", "Keuangan", Wallet],
                  ] as const
                ).map(([id, label, SubIcon]) => (
                  <button
                    key={id}
                    type="button"
                    className={`nav-sublink ${businessSubmenu === id ? "active" : ""}`}
                    aria-current={businessSubmenu === id ? "page" : undefined}
                    onClick={() => {
                      setBusinessSubmenu(id);
                      setMobileNavOpen(false);
                    }}
                  >
                    <SubIcon size={15} aria-hidden />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Intelligence Studio (Nested when active) */}
          <div className="nav-group">
            <button
              type="button"
              className="nav-link"
              aria-label="Intelligence Studio"
              aria-current={activeStudio === "intelligence" ? "page" : undefined}
              aria-expanded={activeStudio === "intelligence"}
              onClick={() => {
                setActiveStudio("intelligence");
                setMobileNavOpen(false);
              }}
            >
              <Sparkles size={18} aria-hidden />
              <span className="sidebar-label flex-1 text-left">Intelligence Studio</span>
              {activeStudio === "intelligence" && !collapsed && (
                <ChevronDown size={15} className="sidebar-label opacity-80" aria-hidden />
              )}
            </button>
            {!isWorksheet && activeStudio === "intelligence" && !collapsed && (
              <div className="nav-submenu" role="group" aria-label="Submenu Intelligence Studio">
                {(
                  [
                    ["ai-review", "AI Business Review", Sparkles],
                    ["simulasi", "Simulasi Harga", Calculator],
                    ["benchmark", "Pembanding Pasar", Scale],
                  ] as const
                ).map(([id, label, SubIcon]) => (
                  <button
                    key={id}
                    type="button"
                    className={`nav-sublink ${intelSubmenu === id ? "active" : ""}`}
                    onClick={() => {
                      setIntelSubmenu(id);
                      setMobileNavOpen(false);
                    }}
                  >
                    <SubIcon size={15} aria-hidden />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Spreadsheet Studio */}
          {worksheetAvailable ? (
            <div className="nav-group">
              <Link
                href="/worksheet"
                aria-label="Lembar kerja"
                aria-current={isWorksheet ? "page" : undefined}
                title="Spreadsheet Studio"
                className="nav-link"
                onClick={() => setMobileNavOpen(false)}
              >
                <FileSpreadsheet size={18} aria-hidden />
                <span className="sidebar-label">Spreadsheet Studio</span>
              </Link>
            </div>
          ) : (
            <button
              type="button"
              className="nav-link opacity-70"
              aria-label="Spreadsheet Studio"
              onClick={() => {
                setActiveStudio("spreadsheet");
                setMobileNavOpen(false);
              }}
            >
              <FileSpreadsheet size={18} aria-hidden />
              <span className="sidebar-label">Spreadsheet Studio</span>
            </button>
          )}

          {/* Creative Studio */}
          <div className="nav-group">
            <button
              type="button"
              className="nav-link"
              aria-label="Creative Studio"
              aria-current={activeStudio === "creative" ? "page" : undefined}
              onClick={() => {
                setActiveStudio("creative");
                setMobileNavOpen(false);
              }}
            >
              <Palette size={18} aria-hidden />
              <span className="sidebar-label">Creative Studio</span>
            </button>
            {!isWorksheet && activeStudio === "creative" && !collapsed && (
              <div className="nav-submenu">
                <button type="button" className="nav-sublink active">
                  <Palette size={15} aria-hidden />
                  <span>Draft Poster &amp; Copy</span>
                </button>
              </div>
            )}
          </div>

          {/* Commerce Studio */}
          <div className="nav-group">
            <button
              type="button"
              className="nav-link"
              aria-label="Commerce Studio"
              aria-current={activeStudio === "commerce" ? "page" : undefined}
              onClick={() => {
                setActiveStudio("commerce");
                setMobileNavOpen(false);
              }}
            >
              <Store size={18} aria-hidden />
              <span className="sidebar-label">Commerce Studio</span>
            </button>
            {!isWorksheet && activeStudio === "commerce" && !collapsed && (
              <div className="nav-submenu">
                <button type="button" className="nav-sublink active">
                  <Globe size={15} aria-hidden />
                  <span>Katalog Publik</span>
                </button>
              </div>
            )}
          </div>

          {/* Social Studio */}
          <div className="nav-group">
            <button
              type="button"
              className="nav-link"
              aria-label="Social Studio"
              aria-current={activeStudio === "social" ? "page" : undefined}
              onClick={() => {
                setActiveStudio("social");
                setMobileNavOpen(false);
              }}
            >
              <Share2 size={18} aria-hidden />
              <span className="sidebar-label">Social Studio</span>
            </button>
            {!isWorksheet && activeStudio === "social" && !collapsed && (
              <div className="nav-submenu">
                <button type="button" className="nav-sublink active">
                  <Share2 size={15} aria-hidden />
                  <span>Draf Kampanye</span>
                </button>
              </div>
            )}
          </div>
        </nav>

        {/* Bottom Sidebar Footer: Pengaturan, Bantuan, Usaha Aktif, Profil */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-footer-link"
            onClick={() => {
              setSettingsOpen(true);
              setMobileNavOpen(false);
            }}
          >
            <Settings size={17} aria-hidden />
            <span className="sidebar-label">Pengaturan</span>
          </button>

          <button
            type="button"
            className="sidebar-footer-link"
            onClick={() => {
              setGlossaryOpen(true);
              setMobileNavOpen(false);
            }}
          >
            <HelpCircle size={17} aria-hidden />
            <span className="sidebar-label">Bantuan</span>
          </button>

          {/* Usaha Aktif Card + Switcher */}
          <div className="sidebar-business-card" title={workspace ? `Bisnis: ${workspace.name}` : "Pilih bisnis"}>
            <div className="workspace-avatar" aria-hidden="true">
              <Building2 size={15} />
            </div>
            <div className="workspace-text sidebar-label">
              <span className="workspace-name">{workspace?.name ?? "Belum ada usaha"}</span>
              <span className="workspace-type flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" aria-hidden="true" />
                {workspace ? "Usaha Aktif" : "Buat usaha"}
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

          {/* Profil Akun Pengguna + Keluar */}
          <div className="sidebar-user-card" title={`Masuk sebagai: ${displayName}`}>
            <div className="user-compact-info">
              <div className="user-avatar font-bold text-[11px]" aria-hidden="true">
                {initials}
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

      <WorkspaceShellContent
        isWorksheet={isWorksheet}
        worksheetAvailable={worksheetAvailable}
        activeStudio={activeStudio}
        setActiveStudio={setActiveStudio}
        businessSubmenu={businessSubmenu}
        setBusinessSubmenu={setBusinessSubmenu}
        intelSubmenu={intelSubmenu}
        setIntelSubmenu={setIntelSubmenu}
        studioTitle={studioLabels[activeStudio]}
        activeSubLabel={activeSubLabel}
        session={session}
        workspaces={workspaces}
        workspace={workspace}
        error={error}
        isOnline={isOnline}
        themeMode={themeMode}
        onToggleLightDark={() => updateTheme(preset, themeMode === "dark" ? "light" : "dark")}
        onOpenMobileNav={() => setMobileNavOpen(true)}
        onOpenCmd={() => setCmdOpen(true)}
        notifOpen={notifOpen}
        setNotifOpen={setNotifOpen}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenGlossary={() => setGlossaryOpen(true)}
        cmdOpen={cmdOpen}
        setCmdOpen={setCmdOpen}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
        glossaryOpen={glossaryOpen}
        setGlossaryOpen={setGlossaryOpen}
        preset={preset}
        setPreset={(p) => updateTheme(p, themeMode)}
        setThemeMode={(m) => updateTheme(preset, m)}
        write={write}
        onRefreshWorkspaces={() => setRevision((n) => n + 1)}
      />
    </div>
  );
}

function WorkspaceShellContent({
  isWorksheet,
  worksheetAvailable,
  activeStudio,
  setActiveStudio,
  businessSubmenu,
  setBusinessSubmenu,
  intelSubmenu,
  setIntelSubmenu,
  studioTitle,
  activeSubLabel,
  session,
  workspaces,
  workspace,
  error,
  isOnline,
  themeMode,
  onToggleLightDark,
  onOpenMobileNav,
  onOpenCmd,
  notifOpen,
  setNotifOpen,
  onOpenSettings,
  onOpenGlossary,
  cmdOpen,
  setCmdOpen,
  settingsOpen,
  setSettingsOpen,
  glossaryOpen,
  setGlossaryOpen,
  preset,
  setPreset,
  setThemeMode,
  write,
  onRefreshWorkspaces,
}: {
  isWorksheet: boolean;
  worksheetAvailable: boolean;
  activeStudio: ActiveStudio;
  setActiveStudio: (s: ActiveStudio) => void;
  businessSubmenu: BusinessSubmenu;
  setBusinessSubmenu: (s: BusinessSubmenu) => void;
  intelSubmenu: IntelligenceSubmenu;
  setIntelSubmenu: (s: IntelligenceSubmenu) => void;
  studioTitle: string;
  activeSubLabel: string;
  session: { token: string; actor_id: string; full_name?: string };
  workspaces?: Workspace[];
  workspace?: Workspace;
  error: string;
  isOnline: boolean;
  themeMode: ThemeMode;
  onToggleLightDark: () => void;
  onOpenMobileNav: () => void;
  onOpenCmd: () => void;
  notifOpen: boolean;
  setNotifOpen: (v: boolean) => void;
  onOpenSettings: () => void;
  onOpenGlossary: () => void;
  cmdOpen: boolean;
  setCmdOpen: (v: boolean) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  glossaryOpen: boolean;
  setGlossaryOpen: (v: boolean) => void;
  preset: ThemePreset;
  setPreset: (p: ThemePreset) => void;
  setThemeMode: (m: ThemeMode) => void;
  write: (path: string, body: object) => Promise<void>;
  onRefreshWorkspaces: () => void;
}) {
  const [profile, setProfile] = useState<WorkspaceProfile>();
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [dailyReport, setDailyReport] = useState<DailyReport>();
  const [rangeReport, setRangeReport] = useState<RangeReport>();
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [movements, setMovements] = useState<StockMovementItem[]>([]);
  const [days, setDays] = useState(7);
  const [selectedDate, setSelectedDate] = useState(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: workspace?.timezone ?? "Asia/Jakarta" }).format(new Date()),
  );
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState("");
  const [wsRevision, setWsRevision] = useState(0);

  const [aiReview, setAiReview] = useState<AIReviewItem>();
  const [loadingReview, setLoadingReview] = useState(false);
  const [reviewError, setReviewError] = useState("");

  const [offeringModalOpen, setOfferingModalOpen] = useState(false);
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [saleModalOpen, setSaleModalOpen] = useState(false);
  const [pricingOffering, setPricingOffering] = useState<Offering | null>(null);
  const [simOfferingId, setSimOfferingId] = useState<string | undefined>();

  useEffect(() => {
    if (!workspace) return;
    let active = true;
    const base = `workspaces/${workspace.workspace_id}`;
    setLoadingData(true);
    setDataError("");

    Promise.all([
      api<{ item: WorkspaceProfile }>(`${base}/profile`, session.token),
      api<{ items: Offering[] }>(`${base}/offerings`, session.token),
      api<{ report: DailyReport }>(`${base}/reports/daily?date=${encodeURIComponent(selectedDate)}`, session.token),
      api<{ report: RangeReport }>(`${base}/reports/range?days=${days}`, session.token),
      api<{ items: PurchaseRecord[] }>(`${base}/purchases`, session.token),
      api<{ items: SaleRecord[] }>(`${base}/sales`, session.token),
      api<{ item: { batches: BatchItem[]; movements: StockMovementItem[] } }>(`${base}/inventory/batches`, session.token),
    ])
      .then(([profRes, offRes, dailyRes, rangeRes, purRes, salRes, invRes]) => {
        if (!active) return;
        setProfile(profRes.item);
        setOfferings(offRes.items);
        setDailyReport(dailyRes.report);
        setRangeReport(rangeRes.report);
        setPurchases(purRes.items);
        setSales(salRes.items);
        setBatches(invRes.item.batches);
        setMovements(invRes.item.movements);
      })
      .catch((failure) => {
        if (!active) return;
        setDataError(formatUnifiedError(failure, "Data usaha gagal dimuat."));
      })
      .finally(() => {
        if (active) setLoadingData(false);
      });

    return () => {
      active = false;
    };
  }, [workspace, session.token, selectedDate, days, wsRevision]);

  async function runAiReview() {
    if (!workspace) return;
    setLoadingReview(true);
    setReviewError("");
    try {
      const { item } = await api<{ item: AIReviewItem }>(
        `workspaces/${workspace.workspace_id}/reports/daily/ai-review`,
        session.token,
        { date: selectedDate },
      );
      setAiReview(item);
    } catch (failure) {
      setReviewError(formatUnifiedError(failure, "AI Review gagal dijalankan."));
    } finally {
      setLoadingReview(false);
    }
  }

  async function saveWorkspaceWrite(endpoint: string, body: object) {
    if (!workspace) return;
    await write(`workspaces/${workspace.workspace_id}/${endpoint}`, body);
    setWsRevision((n) => n + 1);
  }

  const alerts = (rangeReport?.inventory_health ?? []).filter((i) => i.status !== "aman");

  const commands: QuickCommandItem[] = [
    {
      id: "go-ringkasan",
      label: "Buka Ringkasan Business Studio",
      category: "Navigasi",
      onSelect: () => {
        setActiveStudio("business");
        setBusinessSubmenu("ringkasan");
      },
    },
    {
      id: "act-sale",
      label: "Catat Penjualan Tunai",
      category: "Tindakan Cepat",
      onSelect: () => setSaleModalOpen(true),
    },
    {
      id: "act-purchase",
      label: "Catat Pembelian Stok",
      category: "Tindakan Cepat",
      onSelect: () => setPurchaseModalOpen(true),
    },
    {
      id: "act-offering",
      label: "Tambah Produk / Jasa Baru",
      category: "Tindakan Cepat",
      onSelect: () => setOfferingModalOpen(true),
    },
    {
      id: "go-simulasi",
      label: "Simulasi Harga & BEP",
      category: "Intelligence Studio",
      onSelect: () => {
        setActiveStudio("intelligence");
        setIntelSubmenu("simulasi");
      },
    },
    {
      id: "go-fefo",
      label: "Persediaan & Batch FEFO",
      category: "Business Studio",
      onSelect: () => {
        setActiveStudio("business");
        setBusinessSubmenu("persediaan");
      },
    },
    {
      id: "go-settings",
      label: "Pengaturan Tema & Kapabilitas Usaha",
      category: "Sistem",
      onSelect: onOpenSettings,
    },
  ];

  return (
    <div className="app-content">
      {/* Top Header Bar */}
      <header className="topbar">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            className="topbar-icon-btn lg:hidden"
            aria-label="Buka menu navigasi"
            onClick={onOpenMobileNav}
          >
            <Menu size={19} aria-hidden />
          </button>

          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
            <span className="hidden sm:inline font-semibold text-[var(--accent)] truncate">{studioTitle}</span>
            <span className="hidden sm:inline text-[var(--muted)]" aria-hidden="true">/</span>
            <span className="font-semibold text-[var(--text)] truncate">{activeSubLabel}</span>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="topbar-search-btn"
            onClick={onOpenCmd}
            aria-label="Cari data, transaksi, atau fitur (Ctrl+K)"
          >
            <Search size={15} className="text-[var(--muted)]" aria-hidden />
            <span className="hidden md:inline text-[var(--muted)] text-[13px]">
              Cari data, transaksi, atau fitur…
            </span>
            <kbd className="hidden sm:inline-block topbar-kbd">Ctrl + K</kbd>
          </button>

          <button
            type="button"
            className="topbar-icon-btn"
            onClick={onToggleLightDark}
            aria-label={themeMode === "dark" ? "Aktifkan mode terang" : "Aktifkan mode gelap"}
            title={themeMode === "dark" ? "Mode Terang" : "Mode Gelap"}
          >
            {themeMode === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
          </button>

          <div className="relative">
            <button
              type="button"
              className="topbar-icon-btn"
              aria-label={`Notifikasi (${alerts.length} perhatian)`}
              aria-expanded={notifOpen}
              onClick={() => setNotifOpen(!notifOpen)}
            >
              <Bell size={17} aria-hidden />
              {alerts.length > 0 && <span className="notif-dot" aria-hidden="true" />}
            </button>

            {notifOpen && (
              <div className="notif-popover" role="dialog" aria-label="Notifikasi Usaha">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2 mb-2">
                  <strong className="text-xs">Perhatian Usaha</strong>
                  <button type="button" className="icon-close-btn" onClick={() => setNotifOpen(false)} aria-label="Tutup notifikasi">
                    <X size={14} />
                  </button>
                </div>
                {alerts.length === 0 ? (
                  <p className="text-xs text-[var(--muted)] py-2">Semua stok dan status usaha terpantau aman.</p>
                ) : (
                  <ul className="grid gap-1.5 text-xs">
                    {alerts.map((a) => (
                      <li key={a.offering_id} className="flex items-center justify-between gap-2 py-1">
                        <span>
                          <strong>{a.name}</strong>: {a.status.replace("_", " ")} ({a.qty_remaining} {a.unit})
                        </span>
                        <button
                          type="button"
                          className="btn-link-sm"
                          onClick={() => {
                            setActiveStudio("business");
                            setBusinessSubmenu("persediaan");
                            setNotifOpen(false);
                          }}
                        >
                          Cek
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {!isOnline && (
        <div className="offline-banner" role="status">
          <WifiOff size={15} aria-hidden />
          <span>Mode Offline: Koneksi internet terputus. Perubahan menunggu koneksi pulih.</span>
        </div>
      )}

      <main id="konten" tabIndex={-1} className="studio-main">
        {error && (
          <div className="ms-alert ms-alert-error flex items-center justify-between gap-2" role="alert">
            <span>{error}</span>
            <button type="button" className="btn-secondary btn-sm" onClick={onRefreshWorkspaces}>
              Muat ulang ruang kerja
            </button>
          </div>
        )}

        {/* Empty Workspaces State */}
        {!isWorksheet && workspaces && workspaces.length === 0 && (
          <section className="bento-card max-w-lg mx-auto">
            <h1 className="text-xl font-bold mb-1">Ruang kerja</h1>
            <p className="text-sm text-[var(--muted)] mb-4">
              Buat profil usaha pertama Anda untuk mulai mencatat produk, persediaan, dan laporan keuangan.
            </p>
            <InlineWorkspaceForm
              label="Buat ruang kerja"
              onSubmit={async (data) => {
                await write("workspaces", {
                  name: String(data.get("name") ?? ""),
                  business_type: String(data.get("type") ?? "umkm_hybrid"),
                  timezone: "Asia/Jakarta",
                });
                onRefreshWorkspaces();
              }}
            >
              <label className="ms-field">
                <span>Nama usaha</span>
                <input name="name" type="text" required placeholder="Contoh: Warung Padi" />
              </label>
              <label className="ms-field">
                <span>Jenis usaha</span>
                <select name="type">
                  <option value="umkm_goods">Perdagangan barang</option>
                  <option value="umkm_service">Jasa</option>
                  <option value="umkm_hybrid">Barang dan jasa</option>
                </select>
              </label>
            </InlineWorkspaceForm>
          </section>
        )}

        {/* Spreadsheet Route */}
        {isWorksheet && (
          !worksheetAvailable || workspaces?.length === 0 ? (
            <Panel title={worksheetAvailable ? "Siapkan ruang kerja" : "Gunakan layar yang lebih lebar"}>
              <p className="mb-3 text-sm text-[var(--muted)]">
                {worksheetAvailable
                  ? "Buat profil usaha di Business Studio untuk memakai lembar kerja."
                  : "Editor lembar kerja tersedia pada layar dengan lebar minimal 1024 piksel."}
              </p>
              <Link className="text-link" href="/">
                <ArrowLeft size={16} aria-hidden /> Kembali ke Business Studio
              </Link>
            </Panel>
          ) : (
            workspace && (
              <Panel title={workspace.name}>
                {dailyReport && !dataError && (
                  <p className="mb-3 text-sm tabular-nums" aria-label="Referensi laporan">
                    Omzet {idr(dailyReport.revenue_idr)} · {dailyReport.period.date} ({dailyReport.period.timezone}) · Laporan harian
                  </p>
                )}
                <Worksheet path={`workspaces/${workspace.workspace_id}/worksheet`} token={session.token} />
              </Panel>
            )
          )
        )}

        {/* Non-worksheet Studio Views */}
        {!isWorksheet && workspace && (
          <>
            {activeStudio === "beranda" && (
              <BerandaView
                workspace={workspace}
                offerings={offerings}
                dailyReport={dailyReport}
                aiReview={aiReview}
                onOpenOffering={() => setOfferingModalOpen(true)}
                onOpenPurchase={() => setPurchaseModalOpen(true)}
                onOpenSale={() => setSaleModalOpen(true)}
                onOpenStudio={(st, sub) => {
                  setActiveStudio(st);
                  if (st === "business" && sub) setBusinessSubmenu(sub as BusinessSubmenu);
                  if (st === "intelligence" && sub) setIntelSubmenu(sub as IntelligenceSubmenu);
                }}
              />
            )}

            {activeStudio === "business" && (
              <BusinessStudioView
                submenu={businessSubmenu}
                setSubmenu={setBusinessSubmenu}
                workspace={workspace}
                profile={profile}
                userDisplayName={session.full_name || session.actor_id}
                token={session.token}
                offerings={offerings}
                dailyReport={dailyReport}
                rangeReport={rangeReport}
                purchases={purchases}
                sales={sales}
                batches={batches}
                movements={movements}
                loadingData={loadingData}
                dataError={dataError}
                days={days}
                setDays={setDays}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                aiReview={aiReview}
                loadingReview={loadingReview}
                reviewError={reviewError}
                onRunAiReview={runAiReview}
                onOpenAiStudio={() => {
                  setActiveStudio("intelligence");
                  setIntelSubmenu("ai-review");
                }}
                onOpenSimulation={(oid) => {
                  setSimOfferingId(oid);
                  setActiveStudio("intelligence");
                  setIntelSubmenu("simulasi");
                }}
                onOpenOfferingModal={() => setOfferingModalOpen(true)}
                onOpenPurchaseModal={() => setPurchaseModalOpen(true)}
                onOpenSaleModal={() => setSaleModalOpen(true)}
                onSelectPricingOffering={(o) => setPricingOffering(o)}
                onRefresh={() => setWsRevision((n) => n + 1)}
              />
            )}

            {activeStudio === "intelligence" && (
              <IntelligenceStudioView
                submenu={intelSubmenu}
                setSubmenu={setIntelSubmenu}
                workspace={workspace}
                token={session.token}
                offerings={offerings}
                dailyReport={dailyReport}
                aiReview={aiReview}
                loadingReview={loadingReview}
                reviewError={reviewError}
                onRunAiReview={runAiReview}
                initialSimOfferingId={simOfferingId}
              />
            )}

            {activeStudio === "spreadsheet" && (
              <Panel title="Spreadsheet Studio">
                <p className="text-sm text-[var(--muted)] mb-3">
                  Editor lembar kerja Univer optimal digunakan pada layar desktop (minimal 1024 piksel).
                </p>
                {worksheetAvailable && (
                  <Link href="/worksheet" className="btn-primary inline-flex">
                    Buka Lembar Kerja <ArrowRight size={15} aria-hidden />
                  </Link>
                )}
              </Panel>
            )}

            {activeStudio === "creative" && (
              <CreativeStudioView workspace={workspace} token={session.token} offerings={offerings} />
            )}

            {activeStudio === "commerce" && (
              <CommerceStudioView workspace={workspace} token={session.token} offerings={offerings} />
            )}

            {activeStudio === "social" && (
              <SocialStudioView workspace={workspace} token={session.token} offerings={offerings} />
            )}
          </>
        )}
      </main>

      {/* Modals & Drawers */}
      <OfferingModal
        open={offeringModalOpen}
        onClose={() => setOfferingModalOpen(false)}
        defaultType={profile && !profile.tracks_inventory ? "service" : "goods"}
        onSubmit={(body) => saveWorkspaceWrite("offerings", body)}
      />

      <PurchaseModal
        open={purchaseModalOpen}
        onClose={() => setPurchaseModalOpen(false)}
        offerings={offerings}
        profile={profile}
        onSubmit={(body) => saveWorkspaceWrite("purchases", body)}
      />

      <SaleModal
        open={saleModalOpen}
        onClose={() => setSaleModalOpen(false)}
        offerings={offerings}
        onSubmit={(body) => saveWorkspaceWrite("sales", body)}
      />

      {workspace && (
        <PricingModal
          offering={pricingOffering}
          workspaceId={workspace.workspace_id}
          token={session.token}
          onClose={() => setPricingOffering(null)}
          onSaved={() => setWsRevision((n) => n + 1)}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        preset={preset}
        setPreset={setPreset}
        mode={themeMode}
        setMode={setThemeMode}
        workspace={workspace}
        profile={profile}
        token={session.token}
        onProfileSaved={(p) => setProfile(p)}
        onWorkspaceCreated={onRefreshWorkspaces}
      />

      <GlossaryModal open={glossaryOpen} onClose={() => setGlossaryOpen(false)} />

      <CommandPaletteModal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        items={commands}
        offerings={offerings}
        onNavigateGlossary={onOpenGlossary}
      />
    </div>
  );
}
