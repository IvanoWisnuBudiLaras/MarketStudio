"use client";

import type { AiPreferences } from "./intelligence-chat-sse";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { Offering, Workspace } from "./client";
import {
  buildBoundedChatMessages,
  buildIntelligenceContext,
  CHAT_MAX_MESSAGE_CHARS,
  ChatCancelledError,
  fetchChatModelStatus,
  formatToolLabel,
  streamWorkspaceChat,
  type ChatMessageItem,
  type ChatModelStatus,
} from "./intelligence-chat-sse";
import {
  boundConversationForStorage,
  CHAT_HISTORY_MAX_CONVERSATIONS,
  CHAT_HISTORY_MAX_MESSAGES,
  deriveConversationTitle,
  intelligenceChatStore,
  isValidPartitionKey,
  StalePartitionError,
  type IntelligenceChatStore,
  type StoredChatConversation,
} from "./intelligence-chat-store";
import { Panel } from "./panel";
import { extractMermaid, extractStructuredArtifact, type ArtifactData } from "./intelligence/artifact-schema";

const STARTER_PROMPTS = [
  "Ringkasan omzet, HPP, dan arus kas hari ini",
  "Produk mana yang perlu diperhatikan hari ini?",
  "Simulasikan diskon 10% untuk produk utama",
];

function nextId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function formatStorageError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return `${err.message} Chat tetap berjalan sementara di memori.`;
  }
  return fallback;
}

export function IntelligenceChatPanel({
  workspace,
  accountId,
  token,
  aiConsent = false,
  aiPreferences,
  offerings,
  periodDate,
  store = intelligenceChatStore,
  onOpenDiagram,
  onOpenArtifact,
}: {
  workspace: Workspace;
  accountId: string;
  token: string;
  aiConsent?: boolean;
  aiPreferences?: AiPreferences;
  offerings: Offering[];
  periodDate?: string;
  store?: IntelligenceChatStore;
  onOpenDiagram?: (source: string) => void;
  onOpenArtifact?: (artifact: ArtifactData) => void;
}) {
  const safeAccountId = accountId.trim();
  const safeWorkspaceId = workspace.workspace_id.trim();
  const hasValidPartition = isValidPartitionKey(safeAccountId, safeWorkspaceId);
  const partitionKey = hasValidPartition ? `${safeAccountId}::${safeWorkspaceId}` : "";

  const [conversations, setConversations] = useState<StoredChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string>(() => nextId("chat"));
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(hasValidPartition);
  const [mutatingHistory, setMutatingHistory] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [modelStatus, setModelStatus] = useState<ChatModelStatus | null>(null);
  const [modelStatusError, setModelStatusError] = useState("");

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const loadSeqRef = useRef(0);
  const activePartitionRef = useRef(partitionKey);
  const conversationsRef = useRef<StoredChatConversation[]>([]);
  const partitionGenerationRef = useRef<number>(0);
  const partitionEpochRef = useRef<Map<string, number>>(new Map());
  const deletedConvIdsRef = useRef<Set<string>>(new Set());
  const logEndRef = useRef<HTMLDivElement | null>(null);

  activePartitionRef.current = partitionKey;

  function getPartitionEpoch(key: string): number {
    return partitionEpochRef.current.get(key) ?? 0;
  }

  function bumpPartitionEpoch(key: string): number {
    const next = getPartitionEpoch(key) + 1;
    partitionEpochRef.current.set(key, next);
    return next;
  }

  function setConversationsSync(
    updater:
      | StoredChatConversation[]
      | ((prev: StoredChatConversation[]) => StoredChatConversation[]),
  ) {
    const next =
      typeof updater === "function" ? updater(conversationsRef.current) : updater;
    conversationsRef.current = next;
    setConversations(next);
  }

  function upsertConversationInMemory(conv: StoredChatConversation) {
    setConversationsSync((prev) => {
      const others = prev.filter((item) => item.id !== conv.id);
      return [conv, ...others].slice(0, CHAT_HISTORY_MAX_CONVERSATIONS);
    });
  }

  function updateAssistantMessageInMemory(
    convId: string,
    assistantId: string,
    updater: (msg: ChatMessageItem) => ChatMessageItem,
  ) {
    setConversationsSync((prev) =>
      prev.map((conv) => {
        if (conv.id !== convId) return conv;
        return {
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((m) => (m.id === assistantId ? updater(m) : m)),
        };
      }),
    );
  }

  async function syncPartitionFromStore(opts: {
    reqAccountId: string;
    reqWorkspaceId: string;
    reqPartition: string;
    staleMessage: string;
  }) {
    const { reqAccountId, reqWorkspaceId, reqPartition, staleMessage } = opts;
    const syncLoadSeq = loadSeqRef.current + 1;
    loadSeqRef.current = syncLoadSeq;
    try {
      const { conversations: fresh, generation } = await store.loadPartition(
        reqAccountId,
        reqWorkspaceId,
      );
      if (
        !mountedRef.current ||
        activePartitionRef.current !== reqPartition ||
        loadSeqRef.current !== syncLoadSeq
      ) {
        return;
      }
      partitionGenerationRef.current = generation;
      setConversationsSync(fresh);
      setActiveConversationId((prevId) =>
        fresh.some((item) => item.id === prevId) ? prevId : (fresh[0]?.id ?? nextId("chat")),
      );
      setStorageError(staleMessage);
    } catch (syncErr) {
      if (
        !mountedRef.current ||
        activePartitionRef.current !== reqPartition ||
        loadSeqRef.current !== syncLoadSeq
      ) {
        return;
      }
      setConversationsSync([]);
      setActiveConversationId(nextId("chat"));
      setStorageError(formatStorageError(syncErr, staleMessage));
    }
  }

  async function persistSnapshot(opts: {
    reqAccountId: string;
    reqWorkspaceId: string;
    reqPartition: string;
    reqEpoch: number;
    reqGeneration: number;
    conversation: StoredChatConversation;
  }): Promise<boolean> {
    const {
      reqAccountId,
      reqWorkspaceId,
      reqPartition,
      reqEpoch,
      reqGeneration,
      conversation,
    } = opts;
    if (!isValidPartitionKey(reqAccountId, reqWorkspaceId)) return false;
    if (getPartitionEpoch(reqPartition) !== reqEpoch) return false;
    if (deletedConvIdsRef.current.has(conversation.id)) return false;
    if (
      conversation.accountId !== reqAccountId ||
      conversation.workspaceId !== reqWorkspaceId
    ) {
      return false;
    }

    try {
      const bounded = boundConversationForStorage(conversation);
      await store.saveConversation(bounded, { expectedGeneration: reqGeneration });
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setStorageError("");
      }
      return true;
    } catch (err) {
      if (err instanceof StalePartitionError) {
        if (mountedRef.current && activePartitionRef.current === reqPartition) {
          await syncPartitionFromStore({
            reqAccountId,
            reqWorkspaceId,
            reqPartition,
            staleMessage: err.message,
          });
        }
        return false;
      }
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setStorageError(
          formatStorageError(
            err,
            "Gagal menyimpan riwayat chat lokal ke IndexedDB. Chat tetap berjalan sementara di memori.",
          ),
        );
      }
      return false;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    requestSeqRef.current += 1;
    const myLoadSeq = loadSeqRef.current + 1;
    loadSeqRef.current = myLoadSeq;
    activePartitionRef.current = partitionKey;

    setConversationsSync([]);
    partitionGenerationRef.current = 0;
    setActiveConversationId(nextId("chat"));
    setInput("");
    setIsStreaming(false);
    setMutatingHistory(false);
    setStorageError("");

    if (!hasValidPartition) {
      setLoadingHistory(false);
      return;
    }

    setLoadingHistory(true);
    store
      .loadPartition(safeAccountId, safeWorkspaceId)
      .then(({ conversations: items, generation }) => {
        if (
          !mountedRef.current ||
          activePartitionRef.current !== partitionKey ||
          loadSeqRef.current !== myLoadSeq
        ) {
          return;
        }
        partitionGenerationRef.current = generation;
        setConversationsSync(items);
        setActiveConversationId(items[0]?.id ?? nextId("chat"));
      })
      .catch((err) => {
        if (
          !mountedRef.current ||
          activePartitionRef.current !== partitionKey ||
          loadSeqRef.current !== myLoadSeq
        ) {
          return;
        }
        setStorageError(
          formatStorageError(
            err,
            "Riwayat chat lokal gagal dimuat. Chat tetap berjalan sementara di memori.",
          ),
        );
      })
      .finally(() => {
        if (
          mountedRef.current &&
          activePartitionRef.current === partitionKey &&
          loadSeqRef.current === myLoadSeq
        ) {
          setLoadingHistory(false);
        }
      });
  }, [hasValidPartition, partitionKey, safeAccountId, safeWorkspaceId, store]);

  useEffect(() => {
    if (!hasValidPartition) {
      setModelStatus(null);
      setModelStatusError("");
      return;
    }
    let active = true;
    setModelStatusError("");
    fetchChatModelStatus(token, fetch, safeWorkspaceId)
      .then((status) => {
        if (active) setModelStatus(status);
      })
      .catch((err) => {
        if (active) {
          setModelStatus(null);
          setModelStatusError(err instanceof Error ? err.message : "Gagal memeriksa model chat.");
        }
      });
    return () => {
      active = false;
    };
  }, [hasValidPartition, token, safeWorkspaceId]);

  const activeConversation =
    conversations.find((conv) => conv.id === activeConversationId) ?? null;
  const messages = activeConversation?.messages ?? [];

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  async function runChatTurn(opts: {
    reqConvId: string;
    reqTitle: string;
    reqCreatedAt: string;
    reqGeneration: number;
    historyForSend: ChatMessageItem[];
    assistantId: string;
  }) {
    const {
      reqConvId,
      reqTitle,
      reqCreatedAt,
      reqGeneration,
      historyForSend,
      assistantId,
    } = opts;
    if (!hasValidPartition) return;

    const reqAccountId = safeAccountId;
    const reqWorkspaceId = safeWorkspaceId;
    const reqPartition = partitionKey;
    const reqEpoch = getPartitionEpoch(reqPartition);

    let currentAssistant: ChatMessageItem = {
      id: assistantId,
      role: "assistant",
      content: "",
      status: "streaming",
      toolCalls: [],
    };

    const buildSnapshot = (items: ChatMessageItem[]): StoredChatConversation => {
      const nowIso = new Date().toISOString();
      const capped = items.slice(-CHAT_HISTORY_MAX_MESSAGES);
      return {
        id: reqConvId,
        accountId: reqAccountId,
        workspaceId: reqWorkspaceId,
        title: reqTitle,
        messages: capped,
        createdAt: reqCreatedAt,
        updatedAt: nowIso,
      };
    };

    let bounded: Array<{ role: "user" | "assistant"; content: string }>;
    try {
      bounded = buildBoundedChatMessages(historyForSend);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pesan tidak valid.";
      currentAssistant = { ...currentAssistant, status: "error", errorMessage: msg };
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        updateAssistantMessageInMemory(reqConvId, assistantId, () => currentAssistant);
      }
      await persistSnapshot({
        reqAccountId,
        reqWorkspaceId,
        reqPartition,
        reqEpoch,
        reqGeneration,
        conversation: buildSnapshot([...historyForSend, currentAssistant]),
      });
      return;
    }
    if (bounded.length === 0) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setIsStreaming(true);

    // Persist user prompt immediately so an abrupt interruption retains the question.
    void persistSnapshot({
      reqAccountId,
      reqWorkspaceId,
      reqPartition,
      reqEpoch,
      reqGeneration,
      conversation: buildSnapshot(historyForSend),
    });

    const context = buildIntelligenceContext({
      periodDate,
      offeringIds: offerings.map((o) => o.offering_id),
    });

    try {
      await streamWorkspaceChat({
        workspaceId: reqWorkspaceId,
        token,
        aiConsent,
        preferences: aiPreferences,
        messages: bounded,
        context,
        signal: controller.signal,
        onMeta: (meta) => {
          if (requestSeqRef.current !== seq || activePartitionRef.current !== reqPartition) return;
          if (meta.model) {
            currentAssistant = { ...currentAssistant, model: meta.model };
            updateAssistantMessageInMemory(reqConvId, assistantId, (m) => ({
              ...m,
              model: meta.model,
            }));
          }
        },
        onToolCall: (toolCall) => {
          if (requestSeqRef.current !== seq || activePartitionRef.current !== reqPartition) return;
          const applyTools = (prevTools: ChatMessageItem["toolCalls"]) =>
            prevTools.some((tc) => tc.id === toolCall.id)
              ? prevTools.map((tc) => (tc.id === toolCall.id ? toolCall : tc))
              : [...prevTools, toolCall];
          currentAssistant = {
            ...currentAssistant,
            toolCalls: applyTools(currentAssistant.toolCalls),
          };
          updateAssistantMessageInMemory(reqConvId, assistantId, (m) => ({
            ...m,
            toolCalls: applyTools(m.toolCalls),
          }));
        },
        onDelta: (delta) => {
          if (requestSeqRef.current !== seq || activePartitionRef.current !== reqPartition) return;
          currentAssistant = {
            ...currentAssistant,
            content: currentAssistant.content + delta,
          };
          updateAssistantMessageInMemory(reqConvId, assistantId, (m) => ({
            ...m,
            content: m.content + delta,
          }));
        },
        onDone: (done) => {
          currentAssistant = {
            ...currentAssistant,
            status: "done",
            model: done.model ?? currentAssistant.model,
            finishReason: done.finish_reason,
          };
          if (requestSeqRef.current !== seq || activePartitionRef.current !== reqPartition) return;
          updateAssistantMessageInMemory(reqConvId, assistantId, (m) => ({
            ...m,
            status: "done",
            model: done.model ?? m.model,
            finishReason: done.finish_reason,
          }));
        },
      });
    } catch (err) {
      if (err instanceof ChatCancelledError) {
        currentAssistant = { ...currentAssistant, status: "cancelled" };
      } else {
        const errorMessage =
          err instanceof Error && err.message
            ? err.message
            : "Permintaan chat gagal diproses. Silakan coba lagi.";
        currentAssistant = {
          ...currentAssistant,
          status: "error",
          errorMessage,
        };
      }
      if (
        mountedRef.current &&
        requestSeqRef.current === seq &&
        activePartitionRef.current === reqPartition
      ) {
        updateAssistantMessageInMemory(reqConvId, assistantId, () => currentAssistant);
      }
    } finally {
      await persistSnapshot({
        reqAccountId,
        reqWorkspaceId,
        reqPartition,
        reqEpoch,
        reqGeneration,
        conversation: buildSnapshot([...historyForSend, currentAssistant]),
      });
      if (
        mountedRef.current &&
        requestSeqRef.current === seq &&
        activePartitionRef.current === reqPartition
      ) {
        controllerRef.current = null;
        setIsStreaming(false);
      }
    }
  }

  function handleSend(rawText?: string) {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition) return;
    const text = (rawText ?? input).trim();
    if (!text) return;

    const existingConv = conversationsRef.current.find((c) => c.id === activeConversationId);
    const baseMessages = existingConv?.messages ?? [];
    const userMsg: ChatMessageItem = {
      id: nextId("u"),
      role: "user",
      content: text,
      status: "done",
      toolCalls: [],
    };
    const assistantId = nextId("a");
    const assistantMsg: ChatMessageItem = {
      id: assistantId,
      role: "assistant",
      content: "",
      status: "streaming",
      toolCalls: [],
    };

    const reqGeneration = partitionGenerationRef.current;
    const nextHistory = [...baseMessages, userMsg];
    const nowIso = new Date().toISOString();
    const convId = existingConv?.id ?? activeConversationId;
    const title =
      existingConv && existingConv.title !== "Percakapan baru"
        ? existingConv.title
        : deriveConversationTitle(nextHistory);
    const createdAt = existingConv?.createdAt ?? nowIso;

    upsertConversationInMemory({
      id: convId,
      accountId: safeAccountId,
      workspaceId: safeWorkspaceId,
      title,
      messages: [...nextHistory, assistantMsg].slice(-CHAT_HISTORY_MAX_MESSAGES),
      createdAt,
      updatedAt: nowIso,
    });

    if (rawText === undefined) setInput("");
    void runChatTurn({
      reqConvId: convId,
      reqTitle: title,
      reqCreatedAt: createdAt,
      reqGeneration,
      historyForSend: nextHistory,
      assistantId,
    });
  }

  function handleStop() {
    controllerRef.current?.abort();
  }

  function handleRetry(failedAssistantId: string) {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition || !activeConversation) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === failedAssistantId);
    if (idx <= 0) return;

    const reqGeneration = partitionGenerationRef.current;
    const historyBeforeFailure = activeConversation.messages.slice(0, idx);
    const replacementId = nextId("a");
    const replacementMsg: ChatMessageItem = {
      id: replacementId,
      role: "assistant",
      content: "",
      status: "streaming",
      toolCalls: [],
    };

    upsertConversationInMemory({
      ...activeConversation,
      updatedAt: new Date().toISOString(),
      messages: [...historyBeforeFailure, replacementMsg],
    });

    void runChatTurn({
      reqConvId: activeConversation.id,
      reqTitle: activeConversation.title,
      reqCreatedAt: activeConversation.createdAt,
      reqGeneration,
      historyForSend: historyBeforeFailure,
      assistantId: replacementId,
    });
  }

  function handleNewConversation() {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition) return;
    setActiveConversationId(nextId("chat"));
    setInput("");
  }

  function handleSelectConversation(convId: string) {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition) return;
    setActiveConversationId(convId);
    setInput("");
  }

  async function handleDeleteConversation(convId: string) {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition) return;

    const reqPartition = partitionKey;
    const reqAccount = safeAccountId;
    const reqWorkspace = safeWorkspaceId;
    const reqGeneration = partitionGenerationRef.current;

    setMutatingHistory(true);
    try {
      const nextGeneration = await store.deleteConversation(convId, reqAccount, reqWorkspace, {
        expectedGeneration: reqGeneration,
      });
      if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
      deletedConvIdsRef.current.add(convId);
      partitionGenerationRef.current = nextGeneration;
      setStorageError("");
      const remaining = conversationsRef.current.filter((item) => item.id !== convId);
      setConversationsSync(remaining);
      if (activeConversationId === convId) {
        setActiveConversationId(remaining[0]?.id ?? nextId("chat"));
      }
    } catch (err) {
      if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
      if (err instanceof StalePartitionError) {
        await syncPartitionFromStore({
          reqAccountId: reqAccount,
          reqWorkspaceId: reqWorkspace,
          reqPartition,
          staleMessage: err.message,
        });
      } else {
        deletedConvIdsRef.current.add(convId);
        setStorageError(
          formatStorageError(
            err,
            "Gagal menghapus percakapan dari IndexedDB. Perubahan tetap berlaku di sesi ini.",
          ),
        );
        const remaining = conversationsRef.current.filter((item) => item.id !== convId);
        setConversationsSync(remaining);
        if (activeConversationId === convId) {
          setActiveConversationId(remaining[0]?.id ?? nextId("chat"));
        }
      }
    } finally {
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setMutatingHistory(false);
      }
    }
  }

  async function handleClearPartition() {
    if (isStreaming || loadingHistory || mutatingHistory || !hasValidPartition) return;
    const reqPartition = partitionKey;
    const reqAccount = safeAccountId;
    const reqWorkspace = safeWorkspaceId;
    bumpPartitionEpoch(reqPartition);
    for (const c of conversationsRef.current) {
      deletedConvIdsRef.current.add(c.id);
    }

    setMutatingHistory(true);
    try {
      const nextGeneration = await store.clearPartition(reqAccount, reqWorkspace);
      if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
      partitionGenerationRef.current = nextGeneration;
      setStorageError("");
    } catch (err) {
      if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
      setStorageError(
        formatStorageError(
          err,
          "Gagal membersihkan riwayat lokal di IndexedDB. Daftar chat sesi ini telah dikosongkan.",
        ),
      );
    } finally {
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setMutatingHistory(false);
      }
    }

    if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
    setConversationsSync([]);
    setActiveConversationId(nextId("chat"));
    setInput("");
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    handleSend();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  const actionsDisabled = isStreaming || loadingHistory || mutatingHistory || !hasValidPartition;

  return (
    <Panel title="Asisten Chat Intelligence (Read-Only)">
      <div className="grid gap-3 min-w-0" data-testid="intelligence-chat-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] min-w-0">
            <Bot size={16} className="text-[var(--ai-accent)] shrink-0" aria-hidden />
            <span className="break-words">
              Workspace: <strong>{workspace.name}</strong> · Riwayat tersimpan lokal di browser ini (tidak disimpan di server)
            </span>
          </div>
          <div className="text-xs shrink-0">
            {modelStatus?.configured && modelStatus.model ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--ai-badge-bg)] text-[var(--ai-badge-text)] font-medium">
                Model: {modelStatus.model}
              </span>
            ) : modelStatus && !modelStatus.configured ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--warning-bg)] text-[var(--warning-text)] font-medium">
                Model chat belum dikonfigurasi
              </span>
            ) : modelStatusError ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--danger-bg)] text-[var(--danger-text)] font-medium">
                Status model gagal dimuat
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">Memeriksa model…</span>
            )}
          </div>
        </div>

        <div className="grid gap-2 min-w-0" aria-label="Riwayat percakapan lokal">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {loadingHistory
                ? "Memuat riwayat lokal…"
                : `Riwayat lokal (${conversations.length}/${CHAT_HISTORY_MAX_CONVERSATIONS})`}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-secondary !text-xs !px-2.5 !py-1.5"
                disabled={actionsDisabled}
                onClick={handleNewConversation}
              >
                <MessageSquarePlus size={14} aria-hidden />
                Percakapan baru
              </button>
              <button
                type="button"
                className="btn-secondary !text-xs !px-2.5 !py-1.5"
                disabled={actionsDisabled || conversations.length === 0}
                onClick={handleClearPartition}
              >
                <Trash2 size={14} aria-hidden />
                Bersihkan riwayat
              </button>
            </div>
          </div>

          {conversations.length > 0 && (
            <div
              className="flex flex-wrap gap-1.5 min-w-0"
              role="list"
              aria-label="Daftar percakapan tersimpan"
            >
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    role="listitem"
                    data-testid="chat-history-item"
                    className={`inline-flex items-center max-w-full rounded-lg border text-xs ${
                      isActive
                        ? "bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--text-primary)]"
                        : "bg-[var(--surface-elevated)] border-[var(--border)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isActive}
                      disabled={actionsDisabled}
                      onClick={() => handleSelectConversation(conv.id)}
                      className="!bg-transparent !border-0 !text-inherit !font-medium !px-2.5 !py-1.5 min-w-0 max-w-[200px] sm:max-w-[240px] truncate text-left"
                      title={conv.title}
                    >
                      {conv.title}
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus percakapan ${conv.title}`}
                      title={`Hapus percakapan ${conv.title}`}
                      disabled={actionsDisabled}
                      onClick={() => handleDeleteConversation(conv.id)}
                      className="!bg-transparent !border-0 !text-[var(--text-muted)] hover:!text-[var(--danger-text)] !px-1.5 !py-1.5 shrink-0"
                    >
                      <X size={13} aria-hidden />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {storageError && (
          <div
            role="alert"
            data-testid="chat-storage-error"
            className="flex items-start gap-2 rounded-lg p-2.5 bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-text)] text-xs"
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden />
            <span>{storageError}</span>
          </div>
        )}

        <div
          role="log"
          aria-label="Percakapan Asisten Intelligence"
          aria-live="polite"
          className="grid gap-3 min-h-[260px] max-h-[460px] overflow-y-auto p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]"
        >
          {!hasValidPartition ? (
            <div className="grid gap-2 content-center py-4">
              <p className="text-sm text-[var(--text-secondary)] m-0">
                Identitas akun dan ruang kerja aktif diperlukan untuk memulai percakapan.
              </p>
            </div>
          ) : loadingHistory ? (
            <div role="status" className="flex items-center gap-2 py-4 text-sm text-[var(--text-secondary)]">
              <Loader2 size={16} className="animate-spin shrink-0" aria-hidden />
              <span>Memuat riwayat percakapan lokal…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="grid gap-3 content-center py-4">
              <p className="text-sm text-[var(--text-secondary)] m-0">
                Ajukan pertanyaan tentang omzet, HPP, arus kas, nilai stok, atau simulasi harga. Asisten hanya membaca data workspace aktif secara real-time.
              </p>
              <div className="flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="!bg-[var(--surface)] !text-[var(--text-primary)] !border !border-[var(--border)] hover:!border-[var(--ai-accent)] !text-xs !font-medium !px-3 !py-1.5"
                    disabled={actionsDisabled}
                    onClick={() => handleSend(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  data-testid={`chat-message-${msg.role}`}
                  className={`flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      isUser
                        ? "bg-[var(--brand)] text-white"
                        : "bg-[var(--surface)] text-[var(--text-primary)] border border-[var(--border)]"
                    }`}
                  >
                    {!isUser && msg.toolCalls.length > 0 && (
                      <div
                        className="flex flex-wrap gap-1.5 mb-2"
                        aria-label="Indikator tool read-only"
                      >
                        {msg.toolCalls.map((tc) => (
                          <span
                            key={tc.id}
                            data-testid="chat-tool-indicator"
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                              tc.status === "completed"
                                ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-text)]"
                                : "bg-[var(--danger-bg)] border-[var(--danger-border)] text-[var(--danger-text)]"
                            }`}
                          >
                            <Wrench size={12} aria-hidden />
                            <span>{formatToolLabel(tc.name)}</span>
                            <span>({tc.name})</span>
                            {tc.status === "completed" ? (
                              <CheckCircle2 size={12} aria-hidden />
                            ) : (
                              <AlertCircle size={12} aria-hidden />
                            )}
                            <span>{tc.status === "completed" ? "Selesai" : "Gagal"}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {msg.content && (
                      <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    )}
                    {!isUser && msg.status === "done" && onOpenDiagram && extractMermaid(msg.content) && (
                      <button type="button" className="btn-secondary mt-2" onClick={() => {
                        const source = extractMermaid(msg.content);
                        if (source) onOpenDiagram(source);
                      }}>Buka diagram</button>
                    )}
                    {!isUser && msg.status === "done" && onOpenArtifact && extractStructuredArtifact(msg.content) && (
                      <button type="button" className="btn-secondary mt-2" onClick={() => {
                        const artifact = extractStructuredArtifact(msg.content);
                        if (artifact) onOpenArtifact(artifact);
                      }}>Buka artefak</button>
                    )}

                    {!isUser && msg.status === "streaming" && (
                      <div
                        role="status"
                        className={`inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] ${
                          msg.content ? "mt-2" : ""
                        }`}
                      >
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                        <span>
                          {msg.content ? "Menerima lanjutan respons…" : "Menghubungi asisten…"}
                        </span>
                      </div>
                    )}

                    {!isUser && msg.status === "cancelled" && (
                      <p className="m-0 mt-1.5 text-xs text-[var(--warning-text)] font-medium">
                        {msg.content ? "Respons dihentikan." : "Permintaan dibatalkan."}
                      </p>
                    )}

                    {!isUser && msg.status === "error" && (
                      <div
                        role="alert"
                        className={`grid gap-2 rounded-lg p-2.5 bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[var(--danger-text)] text-xs ${
                          msg.content ? "mt-2" : ""
                        }`}
                      >
                        <div className="flex items-start gap-1.5 font-medium">
                          <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden />
                          <span>{msg.errorMessage ?? "Permintaan chat gagal."}</span>
                        </div>
                        <div>
                          <button
                            type="button"
                            disabled={actionsDisabled}
                            onClick={() => handleRetry(msg.id)}
                            className="!text-xs !px-2.5 !py-1 !bg-[var(--surface)] !text-[var(--text-primary)] !border !border-[var(--border)]"
                          >
                            <RotateCcw size={12} aria-hidden />
                            Coba lagi
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={logEndRef} />
        </div>

        <form onSubmit={onSubmit} className="grid gap-2">
          <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
            <span>Tulis pertanyaan untuk Asisten Intelligence</span>
            <textarea
              aria-label="Pertanyaan asisten Intelligence Studio"
              rows={2}
              maxLength={CHAT_MAX_MESSAGE_CHARS}
              placeholder="Contoh: Berapa omzet dan HPP hari ini, atau simulasikan harga jual Rp 25.000..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={actionsDisabled}
              className="w-full resize-y"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">
              Enter untuk kirim · Shift+Enter baris baru · Maks {CHAT_MAX_MESSAGE_CHARS} karakter
            </span>
            <div className="flex items-center gap-2">
              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="!bg-[var(--danger-text)] !text-white"
                >
                  <Square size={14} aria-hidden />
                  Hentikan
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() || actionsDisabled}
                >
                  <Send size={14} aria-hidden />
                  Kirim
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </Panel>
  );
}
