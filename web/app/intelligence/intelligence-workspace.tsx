"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import {
  ChatComposer,
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
} from "@astryxdesign/core/Chat";
import { Markdown } from "@astryxdesign/core/Markdown";
import {
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  Maximize2,
  Minimize2,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Rows2,
  Save,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { AIReviewItem, Offering, Workspace } from "../client";
import { ARTIFACT_CATALOG, WorkspaceComponentRenderer } from "./component-registry";
import { deleteArtifact, listArtifacts, saveArtifact } from "./storage";
import type {
  ArtifactType,
  ChatMessageItem,
  SavedArtifact,
  ToolActivity,
  WorkspaceLayoutMode,
  WorkspaceTab,
} from "./types";

const STATUS_BADGE_MAP: Record<
  ToolActivity["status"],
  { variant: "neutral" | "info" | "warning" | "success" | "error"; label: string }
> = {
  waiting: { variant: "neutral", label: "Menunggu" },
  processing: { variant: "info", label: "Sedang diproses" },
  confirmation_required: { variant: "warning", label: "Membutuhkan konfirmasi" },
  succeeded: { variant: "success", label: "Berhasil" },
  failed: { variant: "error", label: "Gagal" },
  cancelled: { variant: "neutral", label: "Dibatalkan" },
};

export function IntelligenceWorkspace({
  workspace,
  offerings,
  aiReview,
  onRunAiReview,
  loadingReview,
}: {
  workspace: Workspace;
  offerings: Offering[];
  aiReview?: AIReviewItem;
  onRunAiReview: () => void;
  loadingReview: boolean;
}) {
  // Ephemeral session-only conversation state (no client/server persistence)
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<WorkspaceLayoutMode>("chat-only");

  // IndexedDB saved artifacts (separated by account/workspace)
  const [savedArtifacts, setSavedArtifacts] = useState<SavedArtifact[]>([]);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [renamingArtifactId, setRenamingArtifactId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [saveNotice, setSaveNotice] = useState("");

  const [chatInput, setChatInput] = useState("");
  const [contextScope, setContextScope] = useState<"all" | "offerings" | "reports">("all");
  const [attachments, setAttachments] = useState<{ name: string; size: number }[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    const req = indexedDB.open("marketstudio_intelligence_artifacts", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("artifacts")) {
        db.createObjectStore("artifacts", { keyPath: "workspaceId" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("artifacts", "readonly");
      const getReq = tx.objectStore("artifacts").get(workspace.workspace_id);
      getReq.onsuccess = () => {
        if (!cancelled && getReq.result?.tabs?.length) {
          setTabs(getReq.result.tabs);
          setActiveTabId(getReq.result.tabs[0].id);
        }
      };
    };
    return () => {
      cancelled = true;
    };
  }, [workspace.workspace_id]);

  useEffect(() => {
    const req = indexedDB.open("marketstudio_intelligence_artifacts", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("artifacts")) {
        db.createObjectStore("artifacts", { keyPath: "workspaceId" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("artifacts", "readwrite");
      tx.objectStore("artifacts").put({ workspaceId: workspace.workspace_id, tabs });
    };
  }, [workspace.workspace_id, tabs]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<"chat" | "workspace">("chat");
  const [splitRatio, setSplitRatio] = useState(46);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const accountKey = workspace.workspace_id;

  useEffect(() => {
    listArtifacts(accountKey).then(setSavedArtifacts);
  }, [accountKey]);

  function handleNewChat() {
    setMessages([]);
    setAttachments([]);
    setIsGenerating(false);
    setMobilePane("chat");
  }

  function addArtifactTab(type: ArtifactType, customTitle?: string, data: Record<string, unknown> = {}) {
    const def = ARTIFACT_CATALOG.find((c) => c.type === type);
    const id = `art_${Date.now().toString(36)}`;
    const newTab: WorkspaceTab = {
      id,
      type,
      title: customTitle ?? def?.label ?? "Artefak",
      data,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
    setLayoutMode((prev) => (prev === "chat-only" ? "horizontal-split" : prev));
    setAddMenuOpen(false);
    setMobilePane("workspace");
    return id;
  }

  async function handleSaveActiveTab() {
    const current = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
    if (!current) return;
    const artifact: SavedArtifact = {
      id: current.id,
      accountKey,
      type: current.type,
      title: current.title,
      data: current.data,
      updatedAt: new Date().toISOString(),
    };
    await saveArtifact(artifact);
    const updated = await listArtifacts(accountKey);
    setSavedArtifacts(updated);
    setSaveNotice(`Artefak "${current.title}" tersimpan.`);
    setTimeout(() => setSaveNotice(""), 2000);
  }

  function handleOpenSavedArtifact(art: SavedArtifact) {
    setTabs((prev) => {
      if (prev.some((t) => t.id === art.id)) return prev;
      return [...prev, { id: art.id, type: art.type, title: art.title, data: art.data }];
    });
    setActiveTabId(art.id);
    setLayoutMode((prev) => (prev === "chat-only" ? "horizontal-split" : prev));
    setArtifactsOpen(false);
    setMobilePane("workspace");
  }

  async function handleRenameSavedArtifact(art: SavedArtifact, nextTitle: string) {
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    await saveArtifact({ ...art, title: trimmed, updatedAt: new Date().toISOString() });
    setTabs((prev) => prev.map((t) => (t.id === art.id ? { ...t, title: trimmed } : t)));
    setSavedArtifacts(await listArtifacts(accountKey));
    setRenamingArtifactId(null);
  }

  async function handleDeleteSavedArtifact(id: string) {
    await deleteArtifact(id);
    setSavedArtifacts(await listArtifacts(accountKey));
  }

  async function handleSend(rawText?: string) {
    const text = (rawText ?? chatInput).trim();
    if (!text) return;

    const userMsg: ChatMessageItem = {
      id: `msg_${Date.now()}`,
      role: "user",
      content: text,
      createdAt: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      attachments: attachments.length ? [...attachments] : undefined,
    };

    const assistantId = `msg_${Date.now() + 1}`;
    const activities: ToolActivity[] = [
      {
        id: `act_read_${Date.now()}`,
        label: `Membaca konteks usaha (${workspace.name})`,
        detail: `${offerings.length} produk/jasa aktif · cakupan: ${contextScope}`,
        status: "succeeded",
      },
    ];

    setMessages((prev) => [
      ...prev,
      userMsg,
      {
        id: assistantId,
        role: "assistant",
        createdAt: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        activities,
        content: "",
      },
    ]);
    if (!rawText) setChatInput("");
    setAttachments([]);
    setIsGenerating(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const contextSummary = [
      `Usaha: ${workspace.name} (${workspace.currency})`,
      `Produk aktif: ${offerings.length}`,
      `Cakupan: ${contextScope}`,
    ].join(" | ");

    const tools = [
      {
        type: "function",
        function: {
          name: "open_artifact",
          description: "Buka atau buat artefak baru di split workspace Intelligence Studio (spreadsheet, table, atau chart).",
          parameters: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["spreadsheet", "table", "chart"] },
              title: { type: "string" },
            },
            required: ["kind", "title"],
          },
        },
      },
    ];

    let replyContent = "";
    let createdTabId: string | undefined;
    const toolCallsMap: Record<number, { name: string; args: string }> = {};

    try {
      const res = await fetch(`/api/workspaces/${encodeURIComponent(workspace.workspace_id)}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          stream: true,
          tools,
          messages: [
            { role: "system", content: `Anda adalah asisten bisnis MarketStudio. Konteks sesi aktif: ${contextSummary}. Gunakan tool open_artifact hanya jika pengguna meminta membuka spreadsheet, tabel, atau grafik. Jawab singkat, akurat, dalam Bahasa Indonesia.` },
            ...messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
            { role: "user", content: text },
          ],
        }),
      });

      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { message?: string };
        replyContent = payload.message || `Gagal menghubungi layanan AI (HTTP ${res.status}).`;
      } else if (!res.body) {
        replyContent = "Stream respons tidak tersedia dari server.";
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n");
          buffer = parts.pop() ?? "";
          for (const line of parts) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === "[DONE]") continue;
            try {
              const chunk = JSON.parse(dataStr) as {
                choices?: Array<{
                  delta?: {
                    content?: string;
                    tool_calls?: Array<{ index?: number; function?: { name?: string; arguments?: string } }>;
                  };
                }>;
                message?: string;
              };
              if (chunk.message && !chunk.choices) {
                replyContent = chunk.message;
                continue;
              }
              const delta = chunk.choices?.[0]?.delta;
              if (delta?.content) {
                replyContent += delta.content;
                setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: replyContent } : m)));
              }
              if (delta?.tool_calls) {
                for (const tc of delta.tool_calls) {
                  const idx = tc.index ?? 0;
                  if (!toolCallsMap[idx]) toolCallsMap[idx] = { name: "", args: "" };
                  if (tc.function?.name) toolCallsMap[idx].name += tc.function.name;
                  if (tc.function?.arguments) toolCallsMap[idx].args += tc.function.arguments;
                }
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }

        for (const tc of Object.values(toolCallsMap)) {
          if (tc.name === "open_artifact") {
            try {
              const parsed = JSON.parse(tc.args) as { kind?: "spreadsheet" | "table" | "chart"; title?: string };
              const kind = parsed.kind ?? "spreadsheet";
              const title = parsed.title || "Artefak Baru";
              createdTabId = addArtifactTab(kind, title);
              activities.push({
                id: `act_tool_${Date.now()}`,
                label: `Membuka ${kind}: ${title}`,
                detail: "Dieksekusi melalui native tool calling",
                status: "succeeded",
              });
            } catch {
              // ignore invalid tool arguments
            }
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        replyContent = replyContent ? `${replyContent}\n\n_(Dihentikan oleh pengguna)_` : "_(Generasi dihentikan oleh pengguna)_";
      } else {
        replyContent = "Koneksi ke layanan AI gagal. Periksa backend atau konfigurasi 9Router.";
      }
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId
          ? { ...m, content: replyContent || (createdTabId ? "Artefak dibuka di split workspace." : "Tidak ada respons dari model."), activities, workspaceTabId: createdTabId }
          : m
      )
    );
  }

  function handlePointerMove(e: PointerEvent) {
    if (!draggingRef.current || !splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (layoutMode === "vertical-split") {
      const pct = ((e.clientY - rect.top) / rect.height) * 100;
      setSplitRatio(Math.min(75, Math.max(25, pct)));
    } else {
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(Math.min(72, Math.max(28, pct)));
    }
  }

  useEffect(() => {
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", onUp);
    };
  });

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;

  return (
    <div className="flex flex-col gap-2 h-[calc(100vh-110px)] min-h-[540px] min-w-0">
      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} aria-hidden />}
            label="Chat Baru"
            onClick={handleNewChat}
          />

          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus size={14} aria-hidden />}
              endContent={<ChevronDown size={12} aria-hidden />}
              label="Tambah Artefak"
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
            size="sm"
            icon={<FolderOpen size={14} aria-hidden />}
            label={`Artefak (${savedArtifacts.length})`}
            onClick={() => setArtifactsOpen(true)}
          />

          {saveNotice && <Badge variant="success" label={saveNotice} />}
        </div>

        <div className="segmented-toggle" role="group" aria-label="Mode tata letak workspace">
          {(
            [
              ["chat-only", "Chat", null],
              ["horizontal-split", "Split", Columns2],
              ["vertical-split", "Vertikal", Rows2],
              ["fullscreen-workspace", "Penuh", Maximize2],
            ] as [WorkspaceLayoutMode, string, typeof Columns2 | null][]
          ).map(([m, lbl, Icon]) => (
            <button
              key={m}
              type="button"
              className={`seg-btn ${layoutMode === m ? "active" : ""}`}
              onClick={() => setLayoutMode(m)}
            >
              {Icon && <Icon size={13} aria-hidden />}
              <span>{lbl}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Pane Switcher */}
      {layoutMode !== "chat-only" && (
        <div className="lg:hidden">
          <div className="segmented-toggle w-fit" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === "chat"}
              className={`seg-btn ${mobilePane === "chat" ? "active" : ""}`}
              onClick={() => setMobilePane("chat")}
            >
              Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === "workspace"}
              className={`seg-btn ${mobilePane === "workspace" ? "active" : ""}`}
              onClick={() => setMobilePane("workspace")}
            >
              Workspace ({tabs.length})
            </button>
          </div>
        </div>
      )}

      {/* Main Split Container */}
      <div
        ref={splitContainerRef}
        className="relative flex-1 min-h-0 flex gap-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
      >
        <div className={`flex-1 min-w-0 min-h-0 flex ${layoutMode === "vertical-split" ? "flex-col" : "flex-row"}`}>
          {/* Chat Pane */}
          {layoutMode !== "fullscreen-workspace" && (
            <div
              className={`astryx-chat-scope flex flex-col min-w-0 min-h-0 ${
                layoutMode !== "chat-only" && mobilePane !== "chat" ? "hidden lg:flex" : "flex"
              }`}
              style={
                layoutMode === "chat-only"
                  ? { flex: 1 }
                  : layoutMode === "vertical-split"
                  ? { height: `${splitRatio}%`, flexShrink: 0 }
                  : { width: `${splitRatio}%`, flexShrink: 0 }
              }
            >
              <ChatLayout
                density="balanced"
                emptyState={
                  <div className="p-6 text-center max-w-md mx-auto grid gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/marketstudio-mark.png"
                      alt="MarketStudio AI"
                      className="w-12 h-12 rounded-2xl mx-auto border border-[var(--border)]"
                    />
                    <h2 className="m-0 text-base font-bold text-[var(--text-primary)]">
                      Intelligence Studio — {workspace.name}
                    </h2>
                    <p className="m-0 text-xs text-[var(--text-muted)]">
                      Tanyakan analisis usaha atau buka artefak Spreadsheet (Univer), Tabel Interaktif, dan Grafik.
                    </p>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {[
                        "Buat lembar analisis HPP dari data usaha saya",
                        "Tampilkan grafik tren penjualan",
                      ].map((sample) => (
                        <Button
                          key={sample}
                          variant="secondary"
                          size="sm"
                          label={sample}
                          onClick={() => handleSend(sample)}
                        />
                      ))}
                    </div>
                  </div>
                }
                composer={
                  <div className="grid gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []).map((f) => ({
                              name: f.name,
                              size: f.size,
                            }));
                            if (files.length) setAttachments((prev) => [...prev, ...files]);
                          }}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Paperclip size={13} aria-hidden />}
                          label="Lampirkan"
                          onClick={() => fileInputRef.current?.click()}
                        />
                        <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                          <Database size={12} aria-hidden />
                          <select
                            value={contextScope}
                            onChange={(e) => setContextScope(e.target.value as typeof contextScope)}
                            className="!border-0 !p-0 !min-h-0 !bg-transparent text-[11px] font-medium"
                            aria-label="Konteks data usaha"
                          >
                            <option value="all">Konteks: Semua Data ({workspace.name})</option>
                            <option value="offerings">Konteks: Katalog ({offerings.length} item)</option>
                            <option value="reports">Konteks: Laporan Harian</option>
                          </select>
                        </label>
                        {attachments.map((att, idx) => (
                          <Badge key={idx} variant="info" label={att.name} />
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isGenerating && (
                          <Button
                            variant="destructive"
                            size="sm"
                            icon={<Square size={12} aria-hidden />}
                            label="Hentikan"
                            onClick={() => setIsGenerating(false)}
                          />
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<RefreshCw size={12} aria-hidden />}
                          label={loadingReview ? "Memuat..." : "Sinkron AI Review"}
                          onClick={onRunAiReview}
                        />
                      </div>
                    </div>

                    <ChatComposer
                      placeholder="Tanyakan atau beri instruksi lainnya..."
                      value={chatInput}
                      onChange={(val) => setChatInput(val)}
                      onSubmit={(val) => handleSend(val)}
                    />
                  </div>
                }
              >
                <ChatMessageList>
                  {messages.map((msg) => (
                    <ChatMessage
                      key={msg.id}
                      sender={msg.role === "user" ? "user" : "assistant"}
                      avatar={
                        msg.role === "assistant" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src="/marketstudio-mark.png"
                            alt="MarketStudio"
                            className="w-7 h-7 rounded-full border border-[var(--border)]"
                          />
                        ) : undefined
                      }
                      metadata={msg.createdAt}
                    >
                      <ChatMessageBubble>
                        <div className="grid gap-2">
                          {msg.role === "assistant" ? (
                            <Markdown>{msg.content}</Markdown>
                          ) : (
                            <span>{msg.content}</span>
                          )}

                          {msg.activities && msg.activities.length > 0 && (
                            <div className="grid gap-1.5 pt-1">
                              {msg.activities.map((act) => {
                                const badgeMeta = STATUS_BADGE_MAP[act.status];
                                return (
                                  <details
                                    key={act.id}
                                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                                  >
                                    <summary className="cursor-pointer flex items-center justify-between gap-2 font-medium text-[var(--text-primary)]">
                                      <span>{act.label}</span>
                                      <Badge variant={badgeMeta.variant} label={badgeMeta.label} />
                                    </summary>
                                    {act.detail && (
                                      <p className="m-0 mt-1 text-[11px] text-[var(--text-muted)]">{act.detail}</p>
                                    )}
                                  </details>
                                );
                              })}
                            </div>
                          )}

                          {msg.role === "assistant" && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {msg.workspaceTabId && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<ExternalLink size={12} aria-hidden />}
                                  label="Buka di workspace"
                                  onClick={() => {
                                    setActiveTabId(msg.workspaceTabId ?? activeTabId);
                                    setLayoutMode((prev) =>
                                      prev === "chat-only" ? "horizontal-split" : prev,
                                    );
                                    setMobilePane("workspace");
                                  }}
                                />
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                isIconOnly
                                icon={copiedId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                                label="Salin respons"
                                onClick={() => {
                                  navigator.clipboard?.writeText(msg.content);
                                  setCopiedId(msg.id);
                                  setTimeout(() => setCopiedId(null), 1500);
                                }}
                              />
                            </div>
                          )}
                        </div>
                      </ChatMessageBubble>
                    </ChatMessage>
                  ))}
                </ChatMessageList>
              </ChatLayout>
            </div>
          )}

          {/* Draggable Resize Handle */}
          {(layoutMode === "horizontal-split" || layoutMode === "vertical-split") && (
            <div
              role="separator"
              aria-orientation={layoutMode === "vertical-split" ? "horizontal" : "vertical"}
              aria-label="Ubah ukuran panel"
              onPointerDown={() => {
                draggingRef.current = true;
              }}
              className={`hidden lg:flex items-center justify-center bg-[var(--border)] hover:bg-[var(--primary)] transition-colors shrink-0 ${
                layoutMode === "vertical-split"
                  ? "h-1.5 w-full cursor-row-resize"
                  : "w-1.5 h-full cursor-col-resize"
              }`}
            />
          )}

          {/* Dynamic Workspace Pane */}
          {layoutMode !== "chat-only" && (
            <div
              className={`flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--surface-elevated)] ${
                mobilePane !== "workspace" ? "hidden lg:flex" : "flex"
              }`}
            >
              {/* Workspace Tabs & Actions Bar */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border)] bg-[var(--surface)] shrink-0">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto">
                  {tabs.map((tab) => {
                    const isSel = tab.id === activeTab?.id;
                    return (
                      <div
                        key={tab.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs shrink-0 ${
                          isSel
                            ? "bg-[var(--selected-bg)] border-[var(--focus-ring)] text-[var(--text-primary)] font-semibold"
                            : "bg-[var(--surface-elevated)] border-[var(--border)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveTabId(tab.id)}
                          className="truncate max-w-[140px]"
                        >
                          {tab.title}
                        </button>
                        <button
                          type="button"
                          aria-label={`Tutup ${tab.title}`}
                          onClick={() => {
                            const nextTabs = tabs.filter((x) => x.id !== tab.id);
                            setTabs(nextTabs);
                            if (activeTabId === tab.id) setActiveTabId(nextTabs[0]?.id ?? null);
                          }}
                          className="text-[var(--text-muted)] hover:text-[var(--danger-text)]"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {activeTab && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Save size={13} aria-hidden />}
                      label="Simpan"
                      onClick={handleSaveActiveTab}
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    icon={layoutMode === "fullscreen-workspace" ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    label={layoutMode === "fullscreen-workspace" ? "Kembalikan split" : "Layar penuh workspace"}
                    onClick={() =>
                      setLayoutMode((prev) =>
                        prev === "fullscreen-workspace" ? "horizontal-split" : "fullscreen-workspace",
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    icon={<X size={14} />}
                    label="Tutup workspace"
                    onClick={() => setLayoutMode("chat-only")}
                  />
                </div>
              </div>

              {/* Active Artifact Surface */}
              <div className="flex-1 min-h-0 p-3 overflow-y-auto">
                {!activeTab ? (
                  <div className="state-box empty h-full">
                    <p className="text-sm font-medium text-[var(--text-primary)]">Workspace masih kosong</p>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Klik <strong>Tambah Artefak</strong> atau buka artefak tersimpan melalui tombol <strong>Artefak</strong>.
                    </p>
                  </div>
                ) : (
                  <WorkspaceComponentRenderer tab={activeTab} />
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Saved Artifacts Modal (IndexedDB, scoped per account) */}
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
                  Disimpan lokal di IndexedDB untuk akun {workspace.name}.
                </p>
              </div>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setArtifactsOpen(false)} />
            </div>

            {savedArtifacts.length === 0 ? (
              <div className="state-box empty !py-8">
                <p className="text-xs text-[var(--text-muted)]">
                  Belum ada artefak tersimpan. Buat artefak lalu klik <strong>Simpan</strong> di workspace.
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
                          handleRenameSavedArtifact(art, renameValue);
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
                            onClick={() => handleDeleteSavedArtifact(art.id)}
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
