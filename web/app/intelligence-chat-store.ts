"use client";

import type { ChatMessageItem, ChatToolCall } from "./intelligence-chat-sse";

export const CHAT_HISTORY_DB_NAME = "marketstudio_intelligence_chat";
export const CHAT_HISTORY_DB_VERSION = 1;
export const CHAT_HISTORY_STORE_NAME = "conversations";
export const CHAT_HISTORY_PARTITION_INDEX = "by_partition";

export const CHAT_HISTORY_MAX_CONVERSATIONS = 30;
export const CHAT_HISTORY_MAX_MESSAGES = 60;
export const CHAT_HISTORY_MAX_MESSAGE_CHARS = 16000;
export const CHAT_HISTORY_MAX_TITLE_CHARS = 80;

export type StoredChatConversation = {
  id: string;
  accountId: string;
  workspaceId: string;
  title: string;
  messages: ChatMessageItem[];
  createdAt: string;
  updatedAt: string;
};

export type IntelligenceChatStore = {
  listConversations: (accountId: string, workspaceId: string) => Promise<StoredChatConversation[]>;
  saveConversation: (conversation: StoredChatConversation) => Promise<StoredChatConversation>;
  deleteConversation: (id: string, accountId: string, workspaceId: string) => Promise<void>;
  clearPartition: (accountId: string, workspaceId: string) => Promise<void>;
};

export function isValidPartitionKey(accountId: unknown, workspaceId: unknown): boolean {
  return (
    typeof accountId === "string" &&
    accountId.trim().length > 0 &&
    accountId.trim().length <= 128 &&
    typeof workspaceId === "string" &&
    workspaceId.trim().length > 0 &&
    workspaceId.trim().length <= 128
  );
}

export function deriveConversationTitle(messages: ReadonlyArray<{ role: string; content: string }>): string {
  const firstUser = messages.find((m) => m.role === "user" && m.content.trim().length > 0);
  if (!firstUser) return "Percakapan baru";
  const singleLine = firstUser.content.replace(/\s+/g, " ").trim();
  if (singleLine.length <= CHAT_HISTORY_MAX_TITLE_CHARS) return singleLine;
  return `${singleLine.slice(0, CHAT_HISTORY_MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

function sanitizeToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatToolCall[] = [];
  for (const tc of raw.slice(0, 12)) {
    if (!tc || typeof tc !== "object") continue;
    const item = tc as Record<string, unknown>;
    const id = typeof item.id === "string" && item.id ? item.id.slice(0, 128) : "";
    const name = typeof item.name === "string" && item.name ? item.name.slice(0, 128) : "";
    if (!id || !name) continue;
    out.push({
      id,
      name,
      status: item.status === "error" ? "error" : "completed",
    });
  }
  return out;
}

function sanitizeMessages(raw: unknown): ChatMessageItem[] {
  if (!Array.isArray(raw)) return [];
  const sanitized: ChatMessageItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (item.role !== "user" && item.role !== "assistant") continue;
    if (typeof item.id !== "string" || !item.id.trim()) continue;

    const rawContent = typeof item.content === "string" ? item.content : "";
    const content =
      rawContent.length > CHAT_HISTORY_MAX_MESSAGE_CHARS
        ? `${rawContent.slice(0, CHAT_HISTORY_MAX_MESSAGE_CHARS - 1)}…`
        : rawContent;

    const rawStatus = item.status;
    let status: ChatMessageItem["status"] = "done";
    if (rawStatus === "cancelled" || rawStatus === "streaming") {
      status = "cancelled";
    } else if (rawStatus === "error") {
      status = "error";
    }

    const msg: ChatMessageItem = {
      id: item.id.slice(0, 128),
      role: item.role,
      content,
      status,
      toolCalls: sanitizeToolCalls(item.toolCalls),
    };
    if (typeof item.model === "string" && item.model) {
      msg.model = item.model.slice(0, 128);
    }
    if (typeof item.finishReason === "string" && item.finishReason) {
      msg.finishReason = item.finishReason.slice(0, 64);
    }
    if (typeof item.errorMessage === "string" && item.errorMessage) {
      msg.errorMessage = item.errorMessage.slice(0, 500);
    }
    sanitized.push(msg);
  }
  if (sanitized.length > CHAT_HISTORY_MAX_MESSAGES) {
    return sanitized.slice(-CHAT_HISTORY_MAX_MESSAGES);
  }
  return sanitized;
}

export function boundConversationForStorage(record: StoredChatConversation): StoredChatConversation {
  if (!isValidPartitionKey(record.accountId, record.workspaceId)) {
    throw new Error("Identitas akun dan workspace wajib valid untuk menyimpan riwayat chat.");
  }
  if (typeof record.id !== "string" || !record.id.trim()) {
    throw new Error("ID percakapan tidak valid.");
  }
  const messages = sanitizeMessages(record.messages);
  const title =
    typeof record.title === "string" && record.title.trim()
      ? record.title.replace(/\s+/g, " ").trim().slice(0, CHAT_HISTORY_MAX_TITLE_CHARS)
      : deriveConversationTitle(messages);

  const nowIso = new Date().toISOString();
  return {
    id: record.id.trim().slice(0, 128),
    accountId: record.accountId.trim(),
    workspaceId: record.workspaceId.trim(),
    title,
    messages,
    createdAt: typeof record.createdAt === "string" && record.createdAt ? record.createdAt : nowIso,
    updatedAt: typeof record.updatedAt === "string" && record.updatedAt ? record.updatedAt : nowIso,
  };
}

function sortConversationsDesc(items: StoredChatConversation[]): StoredChatConversation[] {
  return [...items].sort((a, b) => {
    const cmp = String(b.updatedAt).localeCompare(String(a.updatedAt));
    if (cmp !== 0) return cmp;
    return String(b.id).localeCompare(String(a.id));
  });
}

export function createIntelligenceChatStore(
  getIdbFactory: () => IDBFactory | undefined = () =>
    typeof indexedDB !== "undefined" ? indexedDB : undefined,
): IntelligenceChatStore {
  function openDb(): Promise<IDBDatabase> {
    let factory: IDBFactory | undefined;
    try {
      factory = getIdbFactory();
    } catch (err) {
      return Promise.reject(
        err instanceof Error ? err : new Error("IndexedDB tidak dapat diakses pada browser ini."),
      );
    }
    if (!factory) {
      return Promise.reject(new Error("IndexedDB tidak tersedia pada browser ini."));
    }
    return new Promise((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = factory.open(CHAT_HISTORY_DB_NAME, CHAT_HISTORY_DB_VERSION);
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Gagal membuka IndexedDB riwayat chat."));
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        const store = db.objectStoreNames.contains(CHAT_HISTORY_STORE_NAME)
          ? req.transaction!.objectStore(CHAT_HISTORY_STORE_NAME)
          : db.createObjectStore(CHAT_HISTORY_STORE_NAME, { keyPath: "id" });
        if (!store.indexNames.contains(CHAT_HISTORY_PARTITION_INDEX)) {
          store.createIndex(CHAT_HISTORY_PARTITION_INDEX, ["accountId", "workspaceId"], {
            unique: false,
          });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Gagal membuka penyimpanan riwayat chat lokal."));
      req.onblocked = () =>
        reject(new Error("Penyimpanan riwayat chat lokal sedang terkunci oleh tab lain."));
    });
  }

  async function listConversations(
    accountId: string,
    workspaceId: string,
  ): Promise<StoredChatConversation[]> {
    if (!isValidPartitionKey(accountId, workspaceId)) return [];
    const safeAccount = accountId.trim();
    const safeWorkspace = workspaceId.trim();
    const db = await openDb();
    try {
      return await new Promise<StoredChatConversation[]>((resolve, reject) => {
        const tx = db.transaction(CHAT_HISTORY_STORE_NAME, "readonly");
        const store = tx.objectStore(CHAT_HISTORY_STORE_NAME);
        const index = store.index(CHAT_HISTORY_PARTITION_INDEX);
        const req = index.getAll(IDBKeyRange.only([safeAccount, safeWorkspace]));
        req.onsuccess = () => {
          const raw = Array.isArray(req.result) ? req.result : [];
          const valid: StoredChatConversation[] = [];
          for (const item of raw) {
            if (
              item &&
              typeof item === "object" &&
              item.accountId === safeAccount &&
              item.workspaceId === safeWorkspace &&
              typeof item.id === "string" &&
              item.id.trim().length > 0
            ) {
              valid.push(boundConversationForStorage(item as StoredChatConversation));
            }
          }
          resolve(sortConversationsDesc(valid).slice(0, CHAT_HISTORY_MAX_CONVERSATIONS));
        };
        req.onerror = () =>
          reject(req.error ?? new Error("Gagal memuat riwayat chat lokal dari IndexedDB."));
      });
    } finally {
      db.close();
    }
  }

  async function saveConversation(
    conversation: StoredChatConversation,
  ): Promise<StoredChatConversation> {
    const bounded = boundConversationForStorage(conversation);
    const db = await openDb();
    try {
      return await new Promise<StoredChatConversation>((resolve, reject) => {
        const tx = db.transaction(CHAT_HISTORY_STORE_NAME, "readwrite");
        const store = tx.objectStore(CHAT_HISTORY_STORE_NAME);
        const existingReq = store.get(bounded.id);
        existingReq.onsuccess = () => {
          const existing = existingReq.result as StoredChatConversation | undefined;
          if (
            existing &&
            (existing.accountId !== bounded.accountId ||
              existing.workspaceId !== bounded.workspaceId)
          ) {
            tx.abort();
            return;
          }
          store.put(bounded);

          const index = store.index(CHAT_HISTORY_PARTITION_INDEX);
          const listReq = index.getAll(IDBKeyRange.only([bounded.accountId, bounded.workspaceId]));
          listReq.onsuccess = () => {
            const raw = Array.isArray(listReq.result) ? listReq.result : [];
            const inPartition = raw.filter(
              (item): item is StoredChatConversation =>
                !!item &&
                typeof item === "object" &&
                item.accountId === bounded.accountId &&
                item.workspaceId === bounded.workspaceId &&
                typeof item.id === "string",
            );
            if (inPartition.length > CHAT_HISTORY_MAX_CONVERSATIONS) {
              const sorted = sortConversationsDesc(inPartition);
              for (const stale of sorted.slice(CHAT_HISTORY_MAX_CONVERSATIONS)) {
                store.delete(stale.id);
              }
            }
          };
        };

        tx.oncomplete = () => resolve(bounded);
        tx.onerror = () =>
          reject(tx.error ?? new Error("Gagal menyimpan riwayat chat ke IndexedDB."));
        tx.onabort = () =>
          reject(
            tx.error ??
              new Error("Penyimpanan riwayat chat dibatalkan karena konflik partisi atau transaksi."),
          );
      });
    } finally {
      db.close();
    }
  }

  async function deleteConversation(
    id: string,
    accountId: string,
    workspaceId: string,
  ): Promise<void> {
    if (!id || !isValidPartitionKey(accountId, workspaceId)) return;
    const safeAccount = accountId.trim();
    const safeWorkspace = workspaceId.trim();
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CHAT_HISTORY_STORE_NAME, "readwrite");
        const store = tx.objectStore(CHAT_HISTORY_STORE_NAME);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const existing = getReq.result as StoredChatConversation | undefined;
          if (
            existing &&
            existing.accountId === safeAccount &&
            existing.workspaceId === safeWorkspace
          ) {
            store.delete(id);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error("Gagal menghapus percakapan dari IndexedDB."));
        tx.onabort = () =>
          reject(tx.error ?? new Error("Penghapusan percakapan dibatalkan."));
      });
    } finally {
      db.close();
    }
  }

  async function clearPartition(accountId: string, workspaceId: string): Promise<void> {
    if (!isValidPartitionKey(accountId, workspaceId)) return;
    const safeAccount = accountId.trim();
    const safeWorkspace = workspaceId.trim();
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CHAT_HISTORY_STORE_NAME, "readwrite");
        const store = tx.objectStore(CHAT_HISTORY_STORE_NAME);
        const index = store.index(CHAT_HISTORY_PARTITION_INDEX);
        const req = index.getAll(IDBKeyRange.only([safeAccount, safeWorkspace]));
        req.onsuccess = () => {
          const raw = Array.isArray(req.result) ? req.result : [];
          for (const item of raw) {
            if (
              item &&
              typeof item === "object" &&
              item.accountId === safeAccount &&
              item.workspaceId === safeWorkspace &&
              typeof item.id === "string"
            ) {
              store.delete(item.id);
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error("Gagal membersihkan riwayat chat partisi aktif."));
        tx.onabort = () =>
          reject(tx.error ?? new Error("Pembersihan riwayat chat dibatalkan."));
      });
    } finally {
      db.close();
    }
  }

  return {
    listConversations,
    saveConversation,
    deleteConversation,
    clearPartition,
  };
}

export const intelligenceChatStore = createIntelligenceChatStore();
