"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertCircle,
  BarChart3,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Tag,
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
  isTransientChatError,
  streamWorkspaceChat,
  type AiPreferences,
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
import { extractWorkbookProposal, type WorkbookProposal } from "./intelligence/workbook-proposal";
import { extractMermaid, extractStructuredArtifact, type ArtifactData } from "./intelligence/artifact-schema";
import { InlineStructuredArtifactCard } from "./intelligence/structured-cards";
import { BrandLogo } from "./brand-logo";
import { useTheme } from "./theme";

const WELCOME_PROMPTS = [
  {
    title: "Analisis HPP produk",
    prompt: "Analisis HPP produk dan margin setiap barang di katalog usaha saya.",
    icon: Calculator,
    lightTint: "!bg-[var(--primary-subtle)] !border-[var(--primary-border)] !text-[var(--primary)]",
    darkTint: "!bg-[#10263D] !border-[#1E3A5F] !text-[#93C5FD]",
  },
  {
    title: "Hitung titik impas (BEP)",
    prompt: "Hitung titik impas atau BEP usaha saya berdasarkan harga dan biaya saat ini.",
    icon: BarChart3,
    lightTint: "!bg-[#ECFDF5] !border-[#A7F3D0] !text-[#047857]",
    darkTint: "!bg-[#0F2922] !border-[#1D4D3E] !text-[#6EE7B7]",
  },
  {
    title: "Evaluasi kesehatan keuangan",
    prompt: "Evaluasi kesehatan keuangan, omzet, HPP, dan arus kas usaha hari ini.",
    icon: ShieldCheck,
    lightTint: "!bg-[#FFFBEB] !border-[#FDE68A] !text-[#B45309]",
    darkTint: "!bg-[#2B2110] !border-[#523B17] !text-[#FCD34D]",
  },
  {
    title: "Tentukan harga jual ideal",
    prompt: "Bantu tentukan harga jual ideal untuk produk utama dengan margin yang sehat.",
    icon: Tag,
    lightTint: "!bg-[#F0F9FF] !border-[#BAE6FD] !text-[#0369A1]",
    darkTint: "!bg-[#0E2438] !border-[#1B4263] !text-[#7DD3FC]",
  },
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
  resetSignal = 0,
  store = intelligenceChatStore,
  onOpenDiagram,
  onOpenArtifact,
  onWorkbookProposal,
  workbookSummary,
  onDiscardWorkbookSummary,
}: {
  workspace: Workspace;
  accountId: string;
  token: string;
  aiConsent?: boolean;
  aiPreferences?: AiPreferences;
  offerings: Offering[];
  periodDate?: string;
  resetSignal?: number;
  store?: IntelligenceChatStore;
  onOpenDiagram?: (source: string) => void;
  onWorkbookProposal?: (proposal: WorkbookProposal) => void;
  workbookSummary?: string;
  onDiscardWorkbookSummary?: () => void;
  onOpenArtifact?: (artifact: ArtifactData) => void;
}) {
  const { resolvedMode } = useTheme();
  const safeAccountId = accountId.trim();
  const safeWorkspaceId = workspace.workspace_id.trim();
  const hasValidPartition = isValidPartitionKey(safeAccountId, safeWorkspaceId);
  const partitionKey = hasValidPartition ? `${safeAccountId}::${safeWorkspaceId}` : "";

  const [conversations, setConversations] = useState<StoredChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string>(() => nextId("chat"));
  const [copiedId, setCopiedId] = useState<string | null>(null);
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
  const resetSignalRef = useRef(resetSignal);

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
    const conversationsBeforeSync = new Set(conversationsRef.current.map(({ id }) => id));
    loadSeqRef.current = syncLoadSeq;
    setLoadingHistory(true);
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
        !conversationsBeforeSync.has(prevId) || fresh.some((item) => item.id === prevId)
          ? prevId
          : (fresh[0]?.id ?? nextId("chat")),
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
      setActiveConversationId((prevId) => conversationsBeforeSync.has(prevId) ? nextId("chat") : prevId);
      setStorageError(formatStorageError(syncErr, staleMessage));
    } finally {
      if (mountedRef.current && activePartitionRef.current === reqPartition && loadSeqRef.current === syncLoadSeq) {
        setLoadingHistory(false);
      }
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
    const resetAtLoad = resetSignalRef.current;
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
        if (resetSignalRef.current === resetAtLoad) setActiveConversationId(items[0]?.id ?? nextId("chat"));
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

    const streamOnce = () =>
      streamWorkspaceChat({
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
    try {
      try {
        await streamOnce();
      } catch (streamErr) {
        if (!isTransientChatError(streamErr) || autoRetriedRef.current.has(assistantId)) throw streamErr;
        // Satu reconnect otomatis; Retry manual tetap tersedia bila gagal lagi.
        autoRetriedRef.current.add(assistantId);
        currentAssistant = { ...currentAssistant, content: "" };
        updateAssistantMessageInMemory(reqConvId, assistantId, (m) => ({ ...m, content: "" }));
        await streamOnce();
      }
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
    const attachment = rawText === undefined ? workbookSummary : undefined;
    const text = [attachment, (rawText ?? input).trim()].filter(Boolean).join("\n\n");
    if (!text || text.length > CHAT_MAX_MESSAGE_CHARS) return;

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
    if (attachment) onDiscardWorkbookSummary?.();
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

  // Satu reconnect otomatis untuk kegagalan jaringan/stream sebelum user menekan Retry.
  const autoRetriedRef = useRef<Set<string>>(new Set());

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

  useEffect(() => {
    if (resetSignalRef.current === resetSignal) return;
    resetSignalRef.current = resetSignal;
    controllerRef.current?.abort();
    controllerRef.current = null;
    requestSeqRef.current += 1;
    setIsStreaming(false);
    setActiveConversationId(nextId("chat"));
    setInput("");
  }, [resetSignal]);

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

  const logoVariant = resolvedMode === "dark" ? "dark" : "light";

  return (
    <div
      className="flex flex-col h-full min-h-0 bg-[var(--surface)] rounded-2xl border border-[var(--border)] overflow-hidden"
      data-testid="intelligence-chat-panel"
    >
        <div className="grid gap-2 min-w-0 shrink-0 px-4 py-2 border-b border-[var(--border)]" aria-label="Riwayat percakapan lokal">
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
              className="flex gap-1.5 min-w-0 overflow-x-auto"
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
                    className={`inline-flex shrink-0 items-center max-w-full rounded-lg border text-xs ${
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

      {/* Main Conversation Area */}
      <div
        role="log"
        aria-label="Percakapan Intelligence Studio"
        aria-live="polite"
        className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-6"
      >
        <div className="max-w-[840px] mx-auto w-full h-full flex flex-col">
          {loadingHistory ? (
            <p role="status" className="text-sm text-[var(--text-muted)]">Memuat riwayat percakapan lokal…</p>
          ) : messages.length === 0 ? (
            /* STATE 01 — Welcome */
            <div className="flex-1 flex flex-col items-center justify-center text-center py-6 gap-6">
              <div className="flex flex-col items-center gap-3">
                <BrandLogo size={52} variant={logoVariant} />
                <h1 className="m-0 text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
                  Mari pahami usahamu.
                </h1>
                <p className="m-0 text-sm text-[var(--text-muted)] max-w-md">
                  Tanyakan apa saja tentang bisnis, keuangan, dan pertumbuhan usahamu.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-2xl">
                {WELCOME_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      disabled={actionsDisabled}
                      onClick={() => void handleSend(item.prompt)}
                      className={`!flex !items-center gap-3 !p-4 rounded-2xl border text-left transition-colors hover:opacity-90 ${
                        resolvedMode === "dark" ? item.darkTint : item.lightTint
                      }`}
                    >
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          resolvedMode === "dark" ? "bg-white/10" : "bg-white/85"
                        }`}
                      >
                        <Icon size={18} aria-hidden />
                      </span>
                      <span className="text-sm font-semibold leading-snug">{item.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            /* STATE 02 — Active Conversation */
            <div className="flex flex-col gap-6 pb-2">
              {messages.map((msg) => {
                const isUser = msg.role === "user";
                if (isUser) {
                  return (
                    <div key={msg.id} data-testid="chat-message-user" className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed bg-[var(--brand-soft)] text-[var(--text-primary)] border border-[var(--border)]">
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                      </div>
                    </div>
                  );
                }

                const workbookProposal = msg.role === "assistant" && msg.status === "done" ? extractWorkbookProposal(msg.content) : null;
                const structured = msg.status === "done" ? extractStructuredArtifact(msg.content) : null;
                const mermaidSrc = msg.status === "done" ? extractMermaid(msg.content) : null;

                return (
                  <div key={msg.id} data-testid="chat-message-assistant" className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      <BrandLogo size={26} variant={logoVariant} />
                    </div>
                    <div className="min-w-0 flex-1 grid gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--text-primary)]">MarketStudio AI</span>
                      </div>

                      {msg.toolCalls.length > 0 && (
                        <div className="flex flex-wrap gap-1.5" aria-label="Indikator tool read-only">
                          {msg.toolCalls.map((tc) => (
                            <span
                              key={tc.id}
                              data-testid="chat-tool-indicator"
                              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${
                                tc.status === "completed"
                                  ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-text)]"
                                  : "bg-[var(--danger-bg)] border-[var(--danger-border)] text-[var(--danger-text)]"
                              }`}
                            >
                              <Wrench size={11} aria-hidden />
                              <span>{formatToolLabel(tc.name)}</span>
                              {tc.status === "completed" && <CheckCircle2 size={11} aria-hidden />}
                              <span className="sr-only">{tc.status === "completed" ? "Selesai" : "Gagal"}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {msg.content && (
                        <div className="text-sm leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
                          {msg.content}
                        </div>
                      )}

                      {workbookProposal && onWorkbookProposal && (
                        <button type="button" className="btn-secondary text-xs" onClick={() => onWorkbookProposal(workbookProposal)}>Tinjau usulan workbook</button>
                      )}

                      {structured && (
                        <InlineStructuredArtifactCard
                          artifact={structured}
                          onOpenCanvas={onOpenArtifact ? () => onOpenArtifact(structured) : undefined}
                        />
                      )}

                      {mermaidSrc && onOpenDiagram && (
                        <div>
                          <button
                            type="button"
                            className="btn-secondary text-xs"
                            onClick={() => onOpenDiagram(mermaidSrc)}
                          >
                            Buka Diagram di Canvas &rarr;
                          </button>
                        </div>
                      )}

                      {msg.status === "streaming" && (
                        <div role="status" className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                          <Loader2 size={14} className="animate-spin" aria-hidden />
                          <span>{msg.content ? "Menyusun analisis…" : "Membaca data usaha…"}</span>
                        </div>
                      )}

                      {msg.status === "done" && msg.content && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            className="!bg-transparent !border-0 !p-1 text-xs !text-[var(--text-muted)] hover:!text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(msg.content);
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              } catch { /* ignore */ }
                            }}
                          >
                            {copiedId === msg.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                            <span>{copiedId === msg.id ? "Disalin" : "Salin"}</span>
                          </button>
                        </div>
                      )}

                      {msg.status === "cancelled" && (
                        <p role="status" className="m-0 text-xs text-[var(--text-muted)]">
                          {msg.content ? "Respons dihentikan." : "Permintaan dibatalkan."}
                        </p>
                      )}

                      {msg.status === "error" && (
                        <div role="alert" className="grid gap-2 rounded-xl p-3 bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[var(--danger-text)] text-xs">
                          <div className="flex items-start gap-1.5 font-medium">
                            <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden />
                            <span>{msg.errorMessage ?? "Permintaan chat gagal."}</span>
                          </div>
                          <div>
                            <button
                              type="button"
                              onClick={() => handleRetry(msg.id)}
                              className="btn-secondary !text-xs !px-2.5 !py-1"
                            >
                              <RotateCcw size={12} aria-hidden /> Coba lagi
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={logEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Pinned Chat Composer */}
      <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 sm:px-6 py-3 shrink-0">
        <form onSubmit={onSubmit} className="max-w-[840px] mx-auto w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 grid gap-2">
          {workbookSummary && (
            <div className="grid gap-1 rounded-lg border border-[var(--border)] p-2 text-xs" aria-label="Ringkasan workbook untuk asisten">
              <p className="m-0">{workbookSummary}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Ringkasan dikirim saat Anda menekan Kirim.</span>
                <button type="button" className="btn-secondary" onClick={onDiscardWorkbookSummary}>Hapus ringkasan</button>
              </div>
            </div>
          )}
          <textarea
            aria-label="Pertanyaan asisten Intelligence Studio"
            rows={2}
            maxLength={CHAT_MAX_MESSAGE_CHARS}
            placeholder="Apa yang ingin kamu ketahui tentang usahamu?"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={actionsDisabled}
            className="w-full resize-none !border-0 !bg-transparent !p-1 text-sm focus:!outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/60">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]">
                <Database size={11} aria-hidden />
                Data Usaha: {workspace.name} ({offerings.length} produk)
              </span>
              {modelStatus?.configured && modelStatus.model ? (
                <span>{modelStatus.model}</span>
              ) : modelStatusError ? (
                <span>{modelStatusError}</span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="!bg-[var(--danger-text)] !text-white !px-3 !py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Square size={13} aria-hidden /> Hentikan
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={actionsDisabled || (!input.trim() && !workbookSummary)
                    || (Boolean(workbookSummary) && input.trim().length + (workbookSummary?.length ?? 0) + 2 > CHAT_MAX_MESSAGE_CHARS)}
                  className="btn-primary !px-3.5 !py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send size={13} aria-hidden /> Kirim
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
