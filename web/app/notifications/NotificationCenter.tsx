"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bell, CheckCheck, ChevronRight, Info, ShieldAlert, X } from "lucide-react";
import type { AppNotificationItem, NotificationCategory } from "./notification-store";

export function NotificationCenter({
  items,
  scopeKey,
  label = "Pusat Notifikasi",
}: {
  items: AppNotificationItem[];
  scopeKey: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | NotificationCategory>("all");
  const [readIds, setReadIds] = useState<string[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const storageKey = `marketstudio.notif.read:${scopeKey}`;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(saved)) setReadIds(saved.filter((v): v is string => typeof v === "string"));
    } catch {
      setReadIds([]);
    }
  }, [storageKey]);

  function persistRead(next: string[]) {
    setReadIds(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next.slice(-100)));
    } catch {
      // Ignore quota errors
    }
  }

  function markRead(id: string) {
    if (!readIds.includes(id)) {
      persistRead([...readIds, id]);
    }
  }

  function markAllRead() {
    persistRead(Array.from(new Set([...readIds, ...items.map((item) => item.id)])));
  }

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const unreadCount = items.filter((item) => !readIds.includes(item.id)).length;
  const filtered = items.filter((item) => (filter === "all" ? true : item.category === filter));

  function renderIcon(severity: AppNotificationItem["severity"]) {
    if (severity === "danger") return <ShieldAlert size={15} className="text-[var(--danger-text)] shrink-0" aria-hidden />;
    if (severity === "warn") return <AlertTriangle size={15} className="text-[var(--warning-text)] shrink-0" aria-hidden />;
    return <Info size={15} className="text-[var(--primary)] shrink-0" aria-hidden />;
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn ms-notif-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sr-only">{unreadCount > 0 ? `${label} (${unreadCount} belum dibaca)` : label}</span>
        <Bell size={17} aria-hidden />
        {unreadCount > 0 && (
          <span className="ms-notif-badge" aria-hidden="true">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="ms-notif-popover"
        >
          <div className="ms-notif-head">
            <div className="flex items-center gap-2">
              <strong className="text-sm font-bold text-[var(--text-primary)]">{label}</strong>
              {unreadCount > 0 && (
                <span className="ms-count-pill">{unreadCount} baru</span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="ms-text-btn"
                  onClick={markAllRead}
                  title="Tandai semua sudah dibaca"
                >
                  <CheckCheck size={14} aria-hidden />
                  <span>Tandai dibaca</span>
                </button>
              )}
            </div>
          </div>

          <div className="ms-notif-filters" role="tablist" aria-label="Filter notifikasi">
            {(
              [
                ["all", "Semua"],
                ["operasional", "Operasional"],
                ["sistem", "Sistem"],
              ] as const
            ).map(([key, text]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={`ms-notif-tab ${filter === key ? "active" : ""}`}
                onClick={() => setFilter(key)}
              >
                {text}
              </button>
            ))}
          </div>

          <div className="ms-notif-list">
            {filtered.length === 0 ? (
              <div className="ms-notif-empty">
                <p className="m-0 text-xs font-medium text-[var(--text-secondary)]">
                  Tidak ada pemberitahuan pada kategori ini.
                </p>
              </div>
            ) : (
              filtered.slice(0, 5).map((item) => {
                const isUnread = !readIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    className={`ms-notif-item ${isUnread ? "unread" : ""}`}
                    onClick={() => markRead(item.id)}
                  >
                    <div className="mt-0.5">{renderIcon(item.severity)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                          {item.title}
                        </span>
                        {isUnread && <span className="ms-unread-dot" aria-label="Belum dibaca" />}
                      </div>
                      <p className="m-0 mt-0.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                        {item.body}
                      </p>
                      {item.actionLabel && item.onAction && (
                        <button
                          type="button"
                          className="ms-notif-action"
                          onClick={(e) => {
                            e.stopPropagation();
                            markRead(item.id);
                            setOpen(false);
                            item.onAction?.();
                          }}
                        >
                          <span>{item.actionLabel}</span>
                          <ChevronRight size={13} aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="ms-notif-foot">
            <button
              type="button"
              className="ms-text-btn"
              onClick={() => {
                setOpen(false);
                setDrawerOpen(true);
              }}
            >
              Lihat semua ({items.length})
            </button>
            <button
              type="button"
              className="ms-text-btn"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {drawerOpen && (
        <div
          className="drawer-backdrop"
          onClick={() => {
            setDrawerOpen(false);
            triggerRef.current?.focus();
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`Semua ${label}`}
            className="help-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="help-drawer-header">
              <div>
                <h2 className="m-0 text-base font-bold">{label}</h2>
                <p className="m-0 text-xs text-[var(--text-muted)]">
                  Ringkasan kondisi operasional &amp; sistem terkini (disinkronkan dari state workspace).
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Tutup panel notifikasi"
                onClick={() => {
                  setDrawerOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <X size={17} aria-hidden />
              </button>
            </div>
            <div className="px-5 py-3 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="ms-notif-filters !p-0 !border-0" role="tablist">
                {(
                  [
                    ["all", `Semua (${items.length})`],
                    ["operasional", "Operasional"],
                    ["sistem", "Sistem"],
                  ] as const
                ).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={filter === key}
                    className={`ms-notif-tab ${filter === key ? "active" : ""}`}
                    onClick={() => setFilter(key)}
                  >
                    {text}
                  </button>
                ))}
              </div>
              {unreadCount > 0 && (
                <button type="button" className="ms-text-btn" onClick={markAllRead}>
                  Tandai semua dibaca
                </button>
              )}
            </div>
            <div className="help-drawer-body">
              {filtered.length === 0 ? (
                <div className="state-box">
                  <p className="m-0 text-sm font-semibold">Semua pemberitahuan bersih</p>
                  <p className="m-0 text-xs text-[var(--text-muted)]">
                    Peringatan stok, biaya belum dinilai, dan informasi sistem akan muncul di sini.
                  </p>
                </div>
              ) : (
                filtered.map((item) => {
                  const isUnread = !readIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`ms-notif-drawer-card ${isUnread ? "unread" : ""}`}
                      onClick={() => markRead(item.id)}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5">{renderIcon(item.severity)}</div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-sm font-semibold text-[var(--text-primary)]">
                              {item.title}
                            </strong>
                            {isUnread && <span className="ms-unread-dot" aria-label="Belum dibaca" />}
                          </div>
                          <p className="m-0 mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                            {item.body}
                          </p>
                          {item.actionLabel && item.onAction && (
                            <button
                              type="button"
                              className="ms-notif-action mt-2"
                              onClick={(e) => {
                                e.stopPropagation();
                                markRead(item.id);
                                setDrawerOpen(false);
                                item.onAction?.();
                              }}
                            >
                              <span>{item.actionLabel}</span>
                              <ChevronRight size={13} aria-hidden />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
