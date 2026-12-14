"use client";

import type { AiPreferences } from "../intelligence-chat-sse";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import {
  ChevronDown,
  FolderOpen,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AIReviewPanel } from "../business-submenus";
import type { AIReviewItem, Offering, Workspace } from "../client";
import { IntelligenceChatPanel } from "../intelligence-chat";
import { IntelligenceSplitWorkspace } from "../intelligence-split";
import { ARTIFACT_CATALOG, WorkspaceComponentRenderer } from "./component-registry";
import {
  deleteArtifact,
  getArtifactPartitionKey,
  listArtifacts,
  loadWorkspaceTabs,
  saveArtifact,
  saveWorkspaceTabs,
} from "./storage";
import type { ArtifactType, SavedArtifact, WorkspaceTab } from "./types";
import { parseArtifact } from "./artifact-schema";
import type { WorkbookProposal } from "./workbook-proposal";
import { WorkbookActions } from "./workbook-actions";

const AI_REVIEW_TAB_ID = "__ai_review__";

export function IntelligenceWorkspace({
  workspace,
  actorId,
  token,
  aiConsent = false,
  aiPreferences,
  offerings,
  aiReview,
  loadingReview,
  reviewError = "",
  onRunAiReview,
  hasReport = true,
}: {
  workspace: Workspace;
  actorId: string;
  token: string;
  aiConsent?: boolean;
  aiPreferences?: AiPreferences;
  offerings: Offering[];
  aiReview?: AIReviewItem;
  loadingReview: boolean;
  reviewError?: string;
  onRunAiReview: () => void;
  hasReport?: boolean;
}) {
  const partitionKey = getArtifactPartitionKey(actorId, workspace.workspace_id) ?? "";

  const [pendingProposal, setPendingProposal] = useState<{ partition: string; value: WorkbookProposal }>();
  const [workbookAnalysis, setWorkbookAnalysis] = useState<{ partition: string; summary: string }>();
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [hydratedPartition, setHydratedPartition] = useState("");
  const [hydratedTabs, setHydratedTabs] = useState<WorkspaceTab[] | null>(null);
  const [storageError, setStorageError] = useState("");
  const storageSessionRef = useRef<AbortController | null>(null);
  const [activeTabId, setActiveTabId] = useState<string>(AI_REVIEW_TAB_ID);
  const [openSignal, setOpenSignal] = useState(0);

  const [savedArtifacts, setSavedArtifacts] = useState<SavedArtifact[]>([]);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [renamingArtifactId, setRenamingArtifactId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [chatResetSignal, setChatResetSignal] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    storageSessionRef.current = controller;
    if (partitionKey) {
      Promise.all([loadWorkspaceTabs(partitionKey, signal), listArtifacts(partitionKey, signal)]).then(
        ([loadedTabs, loadedArtifacts]) => {
          if (signal.aborted) return;
          setTabs(loadedTabs);
          setHydratedTabs(loadedTabs);
          setSavedArtifacts(loadedArtifacts);
          setHydratedPartition(partitionKey);
        },
        () => {
          if (!signal.aborted) setStorageError("Artefak lokal gagal dimuat. Muat ulang sebelum mengubahnya.");
        },
      );
    }
    return () => { controller.abort(); };
  }, [partitionKey]);

  useEffect(() => {
    if (hydratedPartition !== partitionKey || !partitionKey || tabs === hydratedTabs) return;
    const session = storageSessionRef.current;
    if (!session) return;
    let current = true;
    void saveWorkspaceTabs(partitionKey, tabs, session.signal).then(
      () => { if (current && !session.signal.aborted) setStorageError(""); },
      () => { if (current && !session.signal.aborted) setStorageError("Tab belum tersimpan di browser. Kosongkan ruang penyimpanan atau coba lagi."); },
    );
    return () => { current = false; };
  }, [hydratedPartition, partitionKey, tabs, hydratedTabs]);

  useEffect(() => { setSaveError(""); setSaveNotice(""); }, [activeTabId]);

  function addArtifactTab(type: ArtifactType, customTitle?: string, data: Record<string, unknown> = {}, origin?: "assistant") {
    if (hydratedPartition !== partitionKey || !partitionKey) return;
    const def = ARTIFACT_CATALOG.find((c) => c.type === type);
    const id = `art_${crypto.randomUUID()}`;
    const newTab: WorkspaceTab = {
      id,
      type,
      title: customTitle ?? def?.label ?? "Artefak",
      data,
      origin,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
    setOpenSignal((n) => n + 1);
    setAddMenuOpen(false);
    return id;
  }

  const activeArtifactTab = tabs.find((t) => t.id === activeTabId) ?? null;

  async function handleSaveActiveTab() {
    const signal = storageSessionRef.current?.signal;
    if (!activeArtifactTab || !signal || hydratedPartition !== partitionKey) return;
    if (!parseArtifact(activeArtifactTab.type, activeArtifactTab.data)) {
      setSaveError("Data artefak tidak valid atau melebihi batas.");
      return;
    }
    const artifact: SavedArtifact = {
      id: activeArtifactTab.id,
      accountKey: partitionKey,
      type: activeArtifactTab.type,
      title: activeArtifactTab.title,
      data: activeArtifactTab.data,
      origin: activeArtifactTab.origin,
      updatedAt: new Date().toISOString(),
    };
    setSaveError("");
    setSaveNotice("");
    try {
      await saveArtifact(artifact, signal);
      const updated = await listArtifacts(partitionKey, signal);
      if (signal.aborted) return;
      setSavedArtifacts(updated);
      setSaveNotice(`Artefak "${activeArtifactTab.title}" tersimpan.`);
      setTimeout(() => { if (!signal.aborted) setSaveNotice(""); }, 2000);
    } catch {
      if (!signal.aborted) setSaveError("Artefak gagal disimpan di browser. Coba lagi.");
    }
  }

  function handleOpenSavedArtifact(art: SavedArtifact) {
    setTabs((prev) => {
      if (prev.some((t) => t.id === art.id)) return prev;
      return [...prev, { id: art.id, type: art.type, title: art.title, data: art.data, origin: art.origin }];
    });
    setActiveTabId(art.id);
    setOpenSignal((n) => n + 1);
    setArtifactsOpen(false);
  }

  async function handleRenameSavedArtifact(art: SavedArtifact, nextTitle: string) {
    const trimmed = nextTitle.trim();
    const signal = storageSessionRef.current?.signal;
    if (!trimmed || !signal || art.accountKey !== partitionKey || hydratedPartition !== partitionKey) return;
    try {
      await saveArtifact({ ...art, title: trimmed, updatedAt: new Date().toISOString() }, signal);
      const updated = await listArtifacts(partitionKey, signal);
      if (signal.aborted) return;
      setTabs((prev) => prev.map((t) => (t.id === art.id ? { ...t, title: trimmed } : t)));
      setSavedArtifacts(updated);
      setRenamingArtifactId(null);
      setSaveError("");
    } catch {
      if (!signal.aborted) setSaveError("Nama artefak gagal disimpan di browser.");
    }
  }

  async function handleDeleteSavedArtifact(id: string) {
    const signal = storageSessionRef.current?.signal;
    if (!signal || hydratedPartition !== partitionKey) return;
    try {
      await deleteArtifact(id, partitionKey, signal);
      const updated = await listArtifacts(partitionKey, signal);
      if (signal.aborted) return;
      setSavedArtifacts(updated);
      setSaveError("");
    } catch {
      if (!signal.aborted) setSaveError("Artefak gagal dihapus dari browser.");
    }
  }

  const toolbarLeading = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="primary"
        size="sm"
        icon={<Plus size={14} aria-hidden />}
        label="Chat Baru"
        onClick={() => setChatResetSignal((n) => n + 1)}
      />
      <div className="relative">
        <Button
          variant="secondary"
          className="btn-secondary"
          size="sm"
          icon={<Plus size={14} aria-hidden />}
          endContent={<ChevronDown size={12} aria-hidden />}
          label="Tambah Artefak"
          isDisabled={!partitionKey || hydratedPartition !== partitionKey}
          onClick={() => setAddMenuOpen((v) => !v)}
        />
        {addMenuOpen && (
          <div
            role="menu"
            className="absolute left-0 mt-1.5 w-52 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-lg py-1 z-50"
          >
            {ARTIFACT_CATALOG.map((item) => (
              <button
                key={item.type}
                type="button"
                role="menuitem"
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                onClick={() => addArtifactTab(item.type, item.label)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <Button
        variant="secondary"
        className="btn-secondary"
        size="sm"
        icon={<FolderOpen size={14} aria-hidden />}
        label={`Artefak (${savedArtifacts.length})`}
        onClick={() => setArtifactsOpen(true)}
      />

      {saveNotice && <Badge variant="success" label={saveNotice} />}
      {storageError && <span role="alert" className="text-xs text-[var(--danger-text)]">{storageError}</span>}
      {saveError && <span role="alert" className="text-xs text-[var(--danger-text)]">{saveError}</span>}
    </div>
  );

  const secondaryPane = (
    <div className="grid gap-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0" role="tablist" aria-label="Panel kanan Intelligence Studio">
          <button
            type="button"
            role="tab"
            aria-selected={activeTabId === AI_REVIEW_TAB_ID}
            className={`btn-secondary !min-h-[36px] !px-2.5 !py-1 text-xs ${
              activeTabId === AI_REVIEW_TAB_ID ? "!border-[var(--primary)] !text-[var(--primary)]" : ""
            }`}
            onClick={() => setActiveTabId(AI_REVIEW_TAB_ID)}
          >
            <Sparkles size={13} aria-hidden />
            <span>AI Business Review</span>
          </button>

          {tabs.map((tab) => {
            const isSel = tab.id === activeArtifactTab?.id;
            return (
              <div
                key={tab.id}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs ${
                  isSel
                    ? "bg-[var(--primary-subtle)] border-[var(--primary)] text-[var(--text-primary)] font-semibold"
                    : "bg-[var(--surface-elevated)] border-[var(--border)] text-[var(--text-secondary)]"
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSel}
                  onClick={() => setActiveTabId(tab.id)}
                  className="!bg-transparent !border-0 !p-0 !min-h-0 !text-inherit truncate max-w-[130px]"
                >
                  {tab.title}
                </button>
                <button
                  type="button"
                  aria-label={`Tutup ${tab.title}`}
                  onClick={() => {
                    const nextTabs = tabs.filter((x) => x.id !== tab.id);
                    setTabs(nextTabs);
                    if (activeTabId === tab.id) {
                      setActiveTabId(nextTabs[0]?.id ?? AI_REVIEW_TAB_ID);
                    }
                  }}
                  className="!bg-transparent !border-0 !p-0.5 !min-h-0 !text-[var(--text-muted)] hover:!text-[var(--danger-text)]"
                >
                  <X size={12} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>

        {activeArtifactTab && activeArtifactTab.type !== "form" && (
          <Button
            variant="secondary"
            size="sm"
            icon={<Save size={13} aria-hidden />}
            label="Simpan"
            onClick={handleSaveActiveTab}
          />
        )}
      </div>

      {activeArtifactTab ? (
        <div className="min-h-[360px] min-w-0">
          {activeArtifactTab.origin === "assistant" && <p role="status" className="text-xs text-[var(--text-muted)]">Dibuat dari jawaban AI. Periksa angka pada laporan usaha sebelum digunakan.</p>}
          {activeArtifactTab.type === "diagram" && (
            <label className="mb-3">
              Sumber diagram Mermaid
              <textarea
                maxLength={8000}
                rows={5}
                value={typeof activeArtifactTab.data?.source === "string" ? activeArtifactTab.data.source : ""}
                onChange={(event) => {
                  const source = event.target.value;
                  setTabs((previous) => previous.map((tab) =>
                    tab.id === activeArtifactTab.id ? { ...tab, data: { ...tab.data, source } } : tab,
                  ));
                }}
              />
            </label>
          )}
          <WorkspaceComponentRenderer tab={activeArtifactTab} offerings={offerings} workspaceId={workspace.workspace_id} token={token} />
        </div>
      ) : (
        <AIReviewPanel
          review={aiReview}
          loading={loadingReview}
          error={reviewError}
          onRun={onRunAiReview}
          disabled={!hasReport}
        />
      )}
    </div>
  );

  return (
    <div className="grid gap-4 min-w-0">
      <WorkbookActions key={partitionKey} workspaceId={workspace.workspace_id} token={token}
        proposal={pendingProposal?.partition === partitionKey ? pendingProposal.value : undefined}
        onPrepareAnalysis={(summary) => setWorkbookAnalysis({ partition: partitionKey, summary })} />
      <IntelligenceSplitWorkspace
        accountId={actorId}
        workspaceId={workspace.workspace_id}
        toolbarLeading={toolbarLeading}
        openSignal={openSignal}
        primary={
          <IntelligenceChatPanel
            workspace={workspace}
            accountId={actorId}
            token={token}
            aiConsent={aiConsent}
            aiPreferences={aiPreferences}
            offerings={offerings}
            resetSignal={chatResetSignal}
            workbookSummary={workbookAnalysis?.partition === partitionKey ? workbookAnalysis.summary : undefined}
            onDiscardWorkbookSummary={() => setWorkbookAnalysis(undefined)}
            onOpenDiagram={(source) => addArtifactTab("diagram", "Diagram dari percakapan", { source }, "assistant")}
            onWorkbookProposal={(value) => setPendingProposal({ partition: partitionKey, value })}
            onOpenArtifact={(artifact) => {
              const { type, ...data } = artifact;
              addArtifactTab(type, "Artefak dari percakapan", data, "assistant");
            }}
          />
        }
        secondary={secondaryPane}
      />

      {artifactsOpen && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setArtifactsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Artefak Tersimpan"
            className="modal-card max-w-lg w-full max-h-[80vh] flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="m-0 text-base font-bold text-[var(--text-primary)]">Artefak Tersimpan</h2>
                <p className="m-0 text-xs text-[var(--text-muted)]">
                  Disimpan lokal di IndexedDB untuk {workspace.name}.
                </p>
              </div>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setArtifactsOpen(false)} />
            </div>

            {savedArtifacts.length === 0 ? (
              <div className="state-box empty !py-8">
                <p className="text-xs text-[var(--text-muted)]">
                  Belum ada artefak tersimpan. Buat artefak lalu klik <strong>Simpan</strong> di panel kanan.
                </p>
              </div>
            ) : (
              <ul className="grid gap-2 overflow-y-auto pr-1">
                {savedArtifacts.map((art) => (
                  <li
                    key={art.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]"
                  >
                    {renamingArtifactId === art.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameSavedArtifact(art, renameValue);
                        }}
                        className="flex items-center gap-1.5 flex-1"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="text-xs flex-1"
                          autoFocus
                        />
                        <Button type="submit" variant="primary" size="sm" label="Simpan" />
                      </form>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate text-[var(--text-primary)]">
                            {art.title}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {art.type === "spreadsheet" ? "Spreadsheet" : art.type === "table" ? "Tabel" : "Grafik"}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="secondary"
                            size="sm"
                            label="Buka"
                            onClick={() => handleOpenSavedArtifact(art)}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            icon={<Pencil size={13} />}
                            label="Ganti nama"
                            onClick={() => {
                              setRenamingArtifactId(art.id);
                              setRenameValue(art.title);
                            }}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            icon={<Trash2 size={13} />}
                            label="Hapus artefak"
                            onClick={() => void handleDeleteSavedArtifact(art.id)}
                          />
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
