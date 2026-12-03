"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, Image as ImageIcon, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { api, formatUserError } from "./client";
import { Panel } from "./panel";
import {
  deleteCreativeImage,
  isSafeImageDataUrl,
  listCreativeImages,
  saveCreativeImage,
  type ImageSize,
  type StoredCreativeImage,
} from "./creative-image-store";

const MAX_PROMPT_CHARS = 1000;

const IMAGE_SIZE_OPTIONS: { value: ImageSize; label: string }[] = [
  { value: "1024x1024", label: "1024 × 1024 (Persegi 1:1)" },
  { value: "512x512", label: "512 × 512 (Ringkas 1:1)" },
  { value: "1024x1536", label: "1024 × 1536 (Potret Story/Poster)" },
  { value: "1536x1024", label: "1536 × 1024 (Lanskap Banner)" },
  { value: "1200x800", label: "1200 × 800 (Kartu Katalog 3:2)" },
];

type ImageGenerationApiResponse = {
  item: {
    model: string;
    provider: string;
    mime_type: string;
    width: number;
    height: number;
    byte_length: number;
    sha256: string;
    data_url: string;
    ephemeral: boolean;
    persisted: boolean;
  };
};

function mimeToExt(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function CreativeImageStudio({
  workspaceId,
  accountId,
  token = "",
}: {
  workspaceId: string;
  accountId: string;
  token?: string;
}) {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<ImageSize>("1024x1024");
  const [artifacts, setArtifacts] = useState<StoredCreativeImage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  const generatingRef = useRef(false);
  const mountedRef = useRef(true);
  const partitionKey = `${accountId}::${workspaceId}`;
  const activePartitionRef = useRef(partitionKey);
  activePartitionRef.current = partitionKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setArtifacts([]);
    setSelectedId(null);
    setError("");
    setLoadingStorage(true);

    listCreativeImages(accountId, workspaceId)
      .then((items) => {
        if (!active) return;
        setArtifacts(items);
        setSelectedId(items[0]?.id ?? null);
      })
      .catch((err) => {
        if (!active) return;
        setError(formatUserError(err, "Gagal memuat riwayat gambar lokal."));
      })
      .finally(() => {
        if (active) setLoadingStorage(false);
      });

    return () => {
      active = false;
    };
  }, [accountId, workspaceId]);

  const activeItem = artifacts.find((a) => a.id === selectedId) ?? artifacts[0] ?? null;

  async function runGenerate(rawPrompt: string, targetSize: ImageSize) {
    const cleanPrompt = rawPrompt.trim();
    if (!cleanPrompt) {
      setError("Prompt gambar tidak boleh kosong.");
      return;
    }
    if (cleanPrompt.length > MAX_PROMPT_CHARS) {
      setError(`Prompt maksimal ${MAX_PROMPT_CHARS} karakter.`);
      return;
    }
    if (!accountId || !workspaceId || generatingRef.current) return;

    const reqAccount = accountId;
    const reqWorkspace = workspaceId;
    const reqPartition = `${reqAccount}::${reqWorkspace}`;

    generatingRef.current = true;
    setGenerating(true);
    setError("");

    try {
      const res = await api<ImageGenerationApiResponse>(
        `workspaces/${reqWorkspace}/images/generations`,
        token,
        { prompt: cleanPrompt, size: targetSize },
      );

      if (!mountedRef.current || activePartitionRef.current !== reqPartition) {
        return;
      }

      const item = res.item;
      if (!item || !isSafeImageDataUrl(item.data_url)) {
        throw new Error("Respons gambar dari server tidak valid.");
      }

      const record: StoredCreativeImage = {
        id: crypto.randomUUID(),
        accountId: reqAccount,
        workspaceId: reqWorkspace,
        prompt: cleanPrompt,
        size: targetSize,
        model: item.model,
        provider: item.provider,
        mimeType: item.mime_type,
        width: item.width,
        height: item.height,
        byteLength: item.byte_length,
        sha256: item.sha256,
        dataUrl: item.data_url.trim(),
        createdAt: new Date().toISOString(),
      };

      await saveCreativeImage(record);
      if (!mountedRef.current || activePartitionRef.current !== reqPartition) {
        return;
      }

      setArtifacts((prev) => [record, ...prev]);
      setSelectedId(record.id);
    } catch (err) {
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setError(formatUserError(err, "Gagal membuat gambar AI."));
      }
    } finally {
      generatingRef.current = false;
      if (mountedRef.current) {
        setGenerating(false);
      }
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runGenerate(prompt, size);
  }

  async function handleDownload(item: StoredCreativeImage) {
    try {
      const response = await fetch(item.dataUrl);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `marketstudio-creative-${item.id.slice(0, 8)}.${mimeToExt(item.mimeType)}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setError(formatUserError(err, "Gagal mengunduh gambar."));
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteCreativeImage(id, accountId, workspaceId);
      setArtifacts((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (selectedId === id) {
          setSelectedId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch (err) {
      setError(formatUserError(err, "Gagal menghapus gambar lokal."));
    }
  }

  return (
    <Panel title="Generator Gambar AI (Creative Studio)">
      <div className="bento-grid-12" data-testid="creative-image-studio">
        <div className="col-span-5 grid gap-3 content-start">
          <p className="text-xs text-[var(--text-muted)] m-0">
            Buat visual promosi langsung dari prompt. Hasil gambar disimpan lokal di browser ini per akun dan ruang kerja.
          </p>

          <form onSubmit={handleSubmit} className="grid gap-3">
            <label>
              Prompt Gambar
              <textarea
                name="imagePrompt"
                rows={4}
                maxLength={MAX_PROMPT_CHARS}
                required
                disabled={generating}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Contoh: Foto produk es kopi susu gula aren di meja kayu hangat dengan pencahayaan pagi"
              />
            </label>

            <label>
              Ukuran Gambar
              <select
                name="imageSize"
                disabled={generating}
                value={size}
                onChange={(e) => setSize(e.target.value as ImageSize)}
              >
                {IMAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={generating || !prompt.trim()}>
                <Sparkles size={15} aria-hidden />
                {generating ? "Membuat Gambar…" : "Buat Gambar"}
              </button>

              {activeItem && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={generating}
                  onClick={() => {
                    setPrompt(activeItem.prompt);
                    setSize(activeItem.size);
                    void runGenerate(activeItem.prompt, activeItem.size);
                  }}
                >
                  <RefreshCw size={15} aria-hidden />
                  Buat Ulang
                </button>
              )}
            </div>
          </form>

          {error && (
            <div role="alert" className="auth-alert error m-0">
              {error}
            </div>
          )}
        </div>

        <div className="col-span-7 grid gap-4 content-start">
          {generating ? (
            <div className="grid gap-2" role="status" aria-busy="true">
              <div className="skeleton h-64 rounded-xl" />
              <p className="text-xs text-[var(--text-muted)] m-0">Sedang membuat gambar AI…</p>
            </div>
          ) : activeItem ? (
            <div className="grid gap-3">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 grid gap-3">
                <img
                  src={activeItem.dataUrl}
                  alt={activeItem.prompt}
                  className="max-w-full max-h-96 object-contain rounded-lg mx-auto"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                  <span>
                    {activeItem.width}×{activeItem.height} · {activeItem.mimeType} · {formatBytes(activeItem.byteLength)}
                  </span>
                  <span className="status-pill info">Tersimpan Lokal</span>
                </div>
                <p className="text-xs m-0 line-clamp-2">{activeItem.prompt}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={generating}
                    onClick={() => void handleDownload(activeItem)}
                  >
                    <Download size={14} aria-hidden />
                    Unduh
                  </button>
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={generating}
                    onClick={() => void handleDelete(activeItem.id)}
                  >
                    <Trash2 size={14} aria-hidden />
                    Hapus
                  </button>
                </div>
              </div>
            </div>
          ) : loadingStorage ? (
            <div className="skeleton h-48 rounded-xl" aria-busy="true" />
          ) : (
            <div className="state-box empty">
              <ImageIcon size={20} className="text-[var(--text-muted)]" aria-hidden />
              <p className="text-sm font-medium">Belum ada gambar AI tersimpan.</p>
              <p className="text-xs text-[var(--text-muted)]">
                Masukkan prompt di samping untuk membuat gambar promosi baru untuk ruang kerja ini.
              </p>
            </div>
          )}

          {artifacts.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Riwayat Gambar Lokal ({artifacts.length})
              </span>
              <div className="grid gap-2 sm:grid-cols-3">
                {artifacts.map((item) => {
                  const selected = activeItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`p-2 rounded-xl border grid gap-1.5 ${
                        selected
                          ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                          : "border-[var(--border)] bg-[var(--surface-elevated)]"
                      }`}
                    >
                      <button
                        type="button"
                        className="!p-0 !bg-transparent !border-0 text-left grid gap-1.5"
                        onClick={() => setSelectedId(item.id)}
                      >
                        <img
                          src={item.dataUrl}
                          alt={item.prompt}
                          className="w-full h-24 object-cover rounded-lg"
                        />
                        <span className="text-xs line-clamp-1 font-medium">{item.prompt}</span>
                      </button>
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          className="btn-secondary text-xs"
                          aria-label={`Unduh gambar ${item.prompt}`}
                          onClick={() => void handleDownload(item)}
                        >
                          <Download size={12} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="btn-secondary text-xs"
                          aria-label={`Hapus gambar ${item.prompt}`}
                          onClick={() => void handleDelete(item.id)}
                        >
                          <Trash2 size={12} aria-hidden />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
