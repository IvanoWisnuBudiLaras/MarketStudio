"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Send,
  Square,
  Wrench,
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
import { Panel } from "./panel";

const STARTER_PROMPTS = [
  "Ringkasan omzet, HPP, dan arus kas hari ini",
  "Produk mana yang perlu diperhatikan hari ini?",
  "Simulasikan diskon 10% untuk produk utama",
];

function nextId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function IntelligenceChatPanel({
  workspace,
  token,
  offerings,
  periodDate,
}: {
  workspace: Workspace;
  token: string;
  offerings: Offering[];
  periodDate?: string;
}) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [modelStatus, setModelStatus] = useState<ChatModelStatus | null>(null);
  const [modelStatusError, setModelStatusError] = useState("");

  const controllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    requestSeqRef.current += 1;
    setMessages([]);
    setInput("");
    setIsStreaming(false);
  }, [workspace.workspace_id]);

  useEffect(() => {
    let active = true;
    setModelStatusError("");
    fetchChatModelStatus(token)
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
  }, [token, workspace.workspace_id]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  async function runChatTurn(historyForSend: ChatMessageItem[], assistantId: string) {
    let bounded: Array<{ role: "user" | "assistant"; content: string }>;
    try {
      bounded = buildBoundedChatMessages(historyForSend);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pesan tidak valid.";
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, status: "error", errorMessage: msg } : m)),
      );
      return;
    }
    if (bounded.length === 0) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setIsStreaming(true);

    const context = buildIntelligenceContext({
      periodDate,
      offeringIds: offerings.map((o) => o.offering_id),
    });

    try {
      await streamWorkspaceChat({
        workspaceId: workspace.workspace_id,
        token,
        messages: bounded,
        context,
        signal: controller.signal,
        onMeta: (meta) => {
          if (requestSeqRef.current !== seq) return;
          if (meta.model) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, model: meta.model } : m)),
            );
          }
        },
        onToolCall: (toolCall) => {
          if (requestSeqRef.current !== seq) return;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const exists = m.toolCalls.some((tc) => tc.id === toolCall.id);
              const nextTools = exists
                ? m.toolCalls.map((tc) => (tc.id === toolCall.id ? toolCall : tc))
                : [...m.toolCalls, toolCall];
              return { ...m, toolCalls: nextTools };
            }),
          );
        },
        onDelta: (delta) => {
          if (requestSeqRef.current !== seq) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
          );
        },
        onDone: (done) => {
          if (requestSeqRef.current !== seq) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    status: "done",
                    model: done.model ?? m.model,
                    finishReason: done.finish_reason,
                  }
                : m,
            ),
          );
        },
      });
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      if (err instanceof ChatCancelledError) {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, status: "cancelled" } : m)),
        );
      } else {
        const errorMessage =
          err instanceof Error && err.message
            ? err.message
            : "Permintaan chat gagal diproses. Silakan coba lagi.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, status: "error", errorMessage } : m,
          ),
        );
      }
    } finally {
      if (requestSeqRef.current === seq) {
        controllerRef.current = null;
        setIsStreaming(false);
      }
    }
  }

  function handleSend(rawText?: string) {
    if (isStreaming) return;
    const text = (rawText ?? input).trim();
    if (!text) return;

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

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    if (rawText === undefined) setInput("");
    void runChatTurn(nextHistory, assistantId);
  }

  function handleStop() {
    controllerRef.current?.abort();
  }

  function handleRetry(failedAssistantId: string) {
    if (isStreaming) return;
    const idx = messages.findIndex((m) => m.id === failedAssistantId);
    if (idx <= 0) return;

    const historyBeforeFailure = messages.slice(0, idx);
    const replacementId = nextId("a");
    const replacementMsg: ChatMessageItem = {
      id: replacementId,
      role: "assistant",
      content: "",
      status: "streaming",
      toolCalls: [],
    };
    setMessages([...historyBeforeFailure, replacementMsg]);
    void runChatTurn(historyBeforeFailure, replacementId);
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

  return (
    <Panel title="Asisten Chat Intelligence (Read-Only)">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Bot size={16} className="text-[var(--ai-accent)] shrink-0" aria-hidden />
            <span>
              Workspace: <strong>{workspace.name}</strong> · Sesi sementara (tidak disimpan di server)
            </span>
          </div>
          <div className="text-xs">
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

        <div
          role="log"
          aria-label="Percakapan Asisten Intelligence"
          aria-live="polite"
          className="grid gap-3 min-h-[260px] max-h-[460px] overflow-y-auto p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]"
        >
          {messages.length === 0 ? (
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
                    disabled={isStreaming}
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
              disabled={isStreaming}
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
                  disabled={!input.trim()}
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
