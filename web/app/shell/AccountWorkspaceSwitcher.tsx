"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, Check, ChevronDown, LogOut, Plus, Settings } from "lucide-react";
import type { Workspace } from "../client";
import { getWorkspaceBranding, type WorkspaceBranding } from "../lib/local-media-store";

export function AccountWorkspaceSwitcher({
  actorId,
  displayName,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onOpenSettings,
  onAddWorkspace,
  onSignOut,
}: {
  actorId: string;
  displayName: string;
  workspaces: Workspace[];
  activeWorkspace?: Workspace;
  onSelectWorkspace: (workspaceId: string) => void;
  onOpenSettings: () => void;
  onAddWorkspace: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [branding, setBranding] = useState<WorkspaceBranding | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!actorId || !activeWorkspace?.workspace_id) {
      setBranding(null);
      return;
    }
    let active = true;
    const load = () => {
      getWorkspaceBranding(actorId, activeWorkspace.workspace_id).then((item) => {
        if (active) setBranding(item);
      });
    };
    load();
    const onUpdated = () => load();
    window.addEventListener("marketstudio:branding-updated", onUpdated);
    return () => {
      active = false;
      window.removeEventListener("marketstudio:branding-updated", onUpdated);
    };
  }, [actorId, activeWorkspace?.workspace_id]);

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

  const bizName = activeWorkspace?.name ?? "Belum ada usaha";
  const initials = (activeWorkspace?.name ?? displayName).slice(0, 2).toUpperCase();

  return (
    <div className="relative" ref={wrapRef} data-tour="account-switcher">
      <button
        ref={triggerRef}
        type="button"
        className="ms-account-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sr-only">Akun dan pengalih usaha</span>
        {branding?.logoDataUrl ? (
          <img
            src={branding.logoDataUrl}
            alt={`Logo ${bizName}`}
            className="ms-account-avatar-img"
          />
        ) : (
          <span className="ms-account-avatar" aria-hidden="true">
            {initials}
          </span>
        )}
        <span className="ms-account-text">
          <span className="ms-account-biz">{bizName}</span>
          <span className="ms-account-user">{displayName}</span>
        </span>
        <ChevronDown size={14} className="ms-account-chevron" aria-hidden />
      </button>

      {open && (
        <div role="menu" aria-label="Menu akun dan usaha" className="ms-account-menu">
          <div className="ms-account-menu-head">
            <div className="flex items-center gap-2.5 min-w-0">
              {branding?.logoDataUrl ? (
                <img
                  src={branding.logoDataUrl}
                  alt={`Logo ${bizName}`}
                  className="w-9 h-9 rounded-lg object-cover border border-[var(--border)] shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-lg bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center font-bold text-xs shrink-0">
                  {initials}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-[var(--text-primary)] truncate">{displayName}</div>
                <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                  {activeWorkspace ? `${activeWorkspace.name}${branding?.motto ? ` · ${branding.motto}` : ""}` : "Pemilik Usaha"}
                </div>
              </div>
            </div>
          </div>

          {workspaces.length > 0 && (
            <div className="ms-account-section">
              <div className="ms-account-section-lbl">Usaha aktif</div>
              <div className="grid gap-1 max-h-44 overflow-y-auto">
                {workspaces.map((ws) => {
                  const active = ws.workspace_id === activeWorkspace?.workspace_id;
                  return (
                    <button
                      key={ws.workspace_id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`ms-account-ws-item ${active ? "active" : ""}`}
                      onClick={() => {
                        onSelectWorkspace(ws.workspace_id);
                        setOpen(false);
                      }}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Building2 size={14} className="shrink-0 opacity-75" aria-hidden />
                        <span className="truncate">{ws.name}</span>
                      </span>
                      {active && <Check size={14} className="text-[var(--primary)] shrink-0" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="ms-account-section">
            <button
              type="button"
              role="menuitem"
              className="ms-account-action"
              onClick={() => {
                setOpen(false);
                onAddWorkspace();
              }}
            >
              <Plus size={15} aria-hidden />
              <span>Tambah Usaha Baru</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ms-account-action"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            >
              <Settings size={15} aria-hidden />
              <span>Pengaturan Akun &amp; Usaha</span>
            </button>
          </div>

          <div className="ms-account-section">
            <button
              type="button"
              role="menuitem"
              className="ms-account-action danger"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
            >
              <LogOut size={15} aria-hidden />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
