"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Download, Image as ImageIcon, RefreshCw, Sparkles } from "lucide-react";
import { api, formatUserError, type Offering } from "./client";
import { enqueuePosterJob, waitForJob, type JobSummary } from "./lib/jobs";
import { Panel } from "./panel";
import { trapTabKey } from "./glossary";
import {
  setCreativeImageArchived,
  isSafeImageDataUrl,
  listCreativeImages,
  saveCreativeImage,
  type ImageSize,
  type PosterStyle,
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

type CreativeAssetItem = {
  asset_id: string;
  title: string;
  mime_type: string;
  sha256: string;
  data_url?: string;
  asset_provenance?: { provider?: string; width?: number; height?: number };
};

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
  offerings = [],
  aiConsent = false,
}: {
  workspaceId: string;
  accountId: string;
  token?: string;
  offerings?: Pick<Offering, "offering_id" | "name">[];
  aiConsent?: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [offeringId, setOfferingId] = useState("");
  const [posterStyle, setPosterStyle] = useState<PosterStyle>("studio");
  const [size, setSize] = useState<ImageSize>("1024x1024");
  const [artifacts, setArtifacts] = useState<StoredCreativeImage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [posterJob, setPosterJob] = useState<JobSummary | null>(null);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<StoredCreativeImage | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const archiveDialogRef = useRef<HTMLDivElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const archiveTriggerRef = useRef<HTMLButtonElement | null>(null);

  const generatingRef = useRef(false);
  const generationRequestRef = useRef<AbortController | null>(null);
  const archiveRunningRef = useRef(false);
  const mountedRef = useRef(true);
  const partitionKey = `${accountId}::${workspaceId}`;
  const activePartitionRef = useRef(partitionKey);
  activePartitionRef.current = partitionKey;

  useEffect(() => {
    if (!createOpen) return;
    const initial = dialogRef.current?.querySelector<HTMLElement>("textarea")
      ?? dialogRef.current?.querySelector<HTMLElement>("select");
    initial?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !generatingRef.current) { setCreateOpen(false); createButtonRef.current?.focus(); }
      else trapTabKey(event, dialogRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createOpen]);

  useEffect(() => {
    if (!archiveTarget) return;
    archiveDialogRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !archiveBusy) { setArchiveTarget(null); setError(""); archiveTriggerRef.current?.focus(); }
      else trapTabKey(event, archiveDialogRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [archiveTarget, archiveBusy]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRequestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setArtifacts([]);
    setSelectedId(null);
    setCreateOpen(false);
    setPosterJob(null);
    setPrompt("");
    setOfferingId("");
    setPosterStyle("studio");
    setError("");
    setArchiveTarget(null);
    setShowArchived(false);
    setSearchQuery("");
    setArchiveBusy(false);
    archiveRunningRef.current = false;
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

  const visibleArtifacts = artifacts.filter((item) => !!item.archived === showArchived && String(item.prompt ?? "").toLocaleLowerCase("id-ID").includes(searchQuery.trim().toLocaleLowerCase("id-ID")));
  const activeItem = visibleArtifacts.find((a) => a.id === selectedId) ?? visibleArtifacts[0] ?? null;

  async function runGenerate(rawPrompt: string, targetSize: ImageSize, offeringId?: string, style: PosterStyle = "studio") {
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

    if (offeringId && token) {
      const reqPartition = `${accountId}::${workspaceId}`;
      const controller = new AbortController();
      generationRequestRef.current = controller;
      generatingRef.current = true;
      setGenerating(true);
      setError("");
      try {
        const job = await enqueuePosterJob(token, workspaceId, {
          asset_id: `img_${crypto.randomUUID().replace(/-/g, "")}`,
          offering_id: offeringId,
          style,
        }, crypto.randomUUID(), aiConsent);
        if (controller.signal.aborted) return;
        const done = await waitForJob(token, workspaceId, job.job_id, (update) => {
          if (mountedRef.current && activePartitionRef.current === reqPartition) setPosterJob(update);
        }, controller.signal);
        if (done.status !== "succeeded") throw new Error(done.error?.message ?? "Pekerjaan poster gagal.");
        const assetId = String((done.result as { asset_id?: string } | null)?.asset_id ?? "");
        const asset = (await api<{ items: CreativeAssetItem[] }>(`workspaces/${workspaceId}/creative-assets`, token))
          .items.find((item) => item.asset_id === assetId);
        if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
        if (!asset?.data_url) throw new Error("Poster selesai, tetapi gambar belum tersedia.");
        const dataUrl = asset.data_url;
        const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
        if (!match || !isSafeImageDataUrl(dataUrl)) throw new Error("Respons gambar dari server tidak valid.");
        const saved = await saveCreativeImage({
          id: crypto.randomUUID(), accountId, workspaceId, offeringId, posterStyle: style, prompt: cleanPrompt, size: targetSize,
          model: "poster", provider: asset.asset_provenance?.provider ?? "server",
          mimeType: match[1], width: asset.asset_provenance?.width ?? 0, height: asset.asset_provenance?.height ?? 0,
          byteLength: Math.floor((match[2].length * 3) / 4), sha256: asset.sha256, dataUrl, createdAt: new Date().toISOString(),
        });
        if (!mountedRef.current || activePartitionRef.current !== reqPartition) return;
        setArtifacts((prev) => [saved, ...prev]);
        setShowArchived(false);
        setSelectedId(saved.id);
        setCreateOpen(false);
        createButtonRef.current?.focus();
      } catch (err) {
        if (!controller.signal.aborted && mountedRef.current && activePartitionRef.current === reqPartition) setError(formatUserError(err, "Gagal membuat poster."));
      } finally {
        generationRequestRef.current = null;
        generatingRef.current = false;
        if (mountedRef.current) {
          setPosterJob(null);
          setGenerating(false);
        }
      }
      return;
    }

    const reqAccount = accountId;
    const reqWorkspace = workspaceId;
    const reqPartition = `${reqAccount}::${reqWorkspace}`;

    const controller = new AbortController();
    generationRequestRef.current = controller;
    generatingRef.current = true;
    setGenerating(true);
    setError("");

    try {
      const res = await api<ImageGenerationApiResponse>(
        `workspaces/${reqWorkspace}/images/generations`,
        token,
        { prompt: cleanPrompt, size: targetSize },
        undefined,
        "POST",
        { aiConsent, signal: controller.signal },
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
      setShowArchived(false);
      setSelectedId(record.id);
      setCreateOpen(false);
      createButtonRef.current?.focus();
    } catch (err) {
      if (mountedRef.current && activePartitionRef.current === reqPartition) {
        setError(formatUserError(err, "Gagal membuat gambar AI."));
      }
    } finally {
      generationRequestRef.current = null;
      generatingRef.current = false;
      if (mountedRef.current) {
        setGenerating(false);
      }
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget as HTMLFormElement);
    const product = offerings.find((item) => item.offering_id === offeringId);
    if (product) {
      const styleLabel = posterStyle === "studio" ? "Pencahayaan studio" : "Ilustrasi editorial";
      void runGenerate(`Ilustrasi sintetis untuk ${product.name} · ${styleLabel}`, "1200x800", product.offering_id, posterStyle);
      return;
    }
    const platform = fields.get("platform");
    const style = fields.get("style");
    const brief = [
      prompt.trim(),
      platform && `Platform: ${platform}.`, style && `Gaya visual: ${style}.`,
    ].filter(Boolean).join("\n");
    void runGenerate(brief, size);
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

  async function handleArchive() {
    if (!archiveTarget || archiveRunningRef.current || !archiveReason.trim()) return;
    archiveRunningRef.current = true;
    const requestPartition = partitionKey;
    setArchiveBusy(true);
    setError("");
    try {
      const updated = await setCreativeImageArchived(archiveTarget.id, accountId, workspaceId, !archiveTarget.archived, archiveReason);
      if (!mountedRef.current || activePartitionRef.current !== requestPartition) return;
      setArtifacts((prev) => prev.map((item) => item.id === updated.id ? updated : item));
      setSelectedId(null);
      setArchiveTarget(null);
      archiveTriggerRef.current?.focus();
    } catch (err) {
      if (mountedRef.current && activePartitionRef.current === requestPartition) setError(formatUserError(err, "Gagal mengubah arsip gambar."));
    } finally {
      if (mountedRef.current && activePartitionRef.current === requestPartition) { archiveRunningRef.current = false; setArchiveBusy(false); }
    }
  }

  return (
    <Panel title="Konten Visual">
      <div className="bento-grid-12" data-testid="creative-image-studio">
        <div className="col-span-12 flex flex-wrap items-center gap-2">
          <button ref={createButtonRef} type="button" onClick={() => { setError(""); setCreateOpen(true); }}><Sparkles size={15} aria-hidden /> Buat Konten</button>
          {activeItem && !activeItem.archived && <button type="button" className="btn-secondary" disabled={generating} onClick={() => void runGenerate(activeItem.prompt, activeItem.size, activeItem.offeringId, activeItem.posterStyle)}><RefreshCw size={15} aria-hidden /> Buat Ulang</button>}
          {!createOpen && !archiveTarget && error && <div role="alert" className="auth-alert error m-0">{error}</div>}
        </div>

        <div className="col-span-12 ms-seg w-fit" role="tablist" aria-label="Status gambar" onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const next = !showArchived;
          setShowArchived(next); setSelectedId(null);
          event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next ? 1 : 0]?.focus();
        }}>
          <button type="button" role="tab" className="ms-seg-btn" tabIndex={showArchived ? -1 : 0} aria-selected={!showArchived} onClick={() => { setShowArchived(false); setSelectedId(null); }}>Aktif ({artifacts.filter((item) => !item.archived).length})</button>
          <button type="button" role="tab" className="ms-seg-btn" tabIndex={showArchived ? 0 : -1} aria-selected={showArchived} onClick={() => { setShowArchived(true); setSelectedId(null); }}>Arsip ({artifacts.filter((item) => item.archived).length})</button>
        </div>

        <label className="col-span-12">Cari gambar<input type="search" value={searchQuery} onChange={(event) => { setSearchQuery(event.target.value); setSelectedId(null); }} placeholder="Cari berdasarkan deskripsi" /></label>

        <div className="col-span-12 grid gap-4 content-start">
          {generating ? (
            <div className="grid gap-2" role="status" aria-busy="true">
              <div className="skeleton h-64 rounded-xl" />
              <p className="text-xs text-[var(--text-muted)] m-0">
                {posterJob?.status === "queued" ? "Poster menunggu antrean." : posterJob?.progress_message || "Sedang membuat gambar AI…"}
              </p>
              {posterJob?.status === "running" && <progress aria-label="Progres poster" value={posterJob.progress} max={100} />}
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
                    onClick={(event) => { archiveTriggerRef.current = event.currentTarget; setArchiveReason(""); setError(""); setArchiveTarget(activeItem); }}
                  >
                    {activeItem.archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />}
                    {activeItem.archived ? "Pulihkan" : "Arsipkan"}
                  </button>
                </div>
              </div>
            </div>
          ) : loadingStorage ? (
            <div className="skeleton h-48 rounded-xl" aria-busy="true" />
          ) : (
            <div className="state-box empty">
              <ImageIcon size={20} className="text-[var(--text-muted)]" aria-hidden />
              <p className="text-sm font-medium">{searchQuery.trim() ? "Tidak ada gambar yang cocok." : showArchived ? "Belum ada gambar dalam arsip." : "Belum ada gambar AI tersimpan."}</p>
              <p className="text-xs text-[var(--text-muted)]">
                Pilih Buat Konten untuk membuat gambar promosi baru untuk ruang kerja ini.
              </p>
            </div>
          )}

          {visibleArtifacts.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Riwayat Gambar Lokal ({visibleArtifacts.length})
              </span>
              <div className="grid gap-2 sm:grid-cols-3">
                {visibleArtifacts.map((item) => {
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
                        className="!p-0 !bg-transparent !border-0 text-left !text-[var(--text-primary)] grid gap-1.5"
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
                          aria-label={`${item.archived ? "Pulihkan" : "Arsipkan"} gambar ${item.prompt}`}
                          onClick={(event) => { archiveTriggerRef.current = event.currentTarget; setArchiveReason(""); setError(""); setArchiveTarget(item); }}
                        >
                          {item.archived ? <ArchiveRestore size={12} aria-hidden /> : <Archive size={12} aria-hidden />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        {createOpen && <div className="modal-backdrop">
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Buat Konten" className="modal-card">
            <h2>Buat Konten</h2>
            <p className="text-xs text-[var(--text-muted)]">Gambar disimpan lokal di browser ini per akun dan ruang kerja.</p>
            <form onSubmit={handleSubmit} className="grid gap-3">
              {!!offerings.length && <label>Produk untuk gambar (opsional)<select name="offering" disabled={generating} value={offeringId} onChange={(event) => setOfferingId(event.target.value)}>
                <option value="">Umum</option>{offerings.map((item) => <option key={item.offering_id} value={item.offering_id}>{item.name}</option>)}
              </select></label>}
              {offeringId ? <>
                <p className="text-xs text-[var(--text-muted)]">Antrean membuat ilustrasi sintetis 3:2 berdasarkan jenis produk. Foto katalog dan teks promosi tidak dikirim.</p>
                <label>Gaya ilustrasi<select disabled={generating} value={posterStyle} onChange={(event) => setPosterStyle(event.target.value as PosterStyle)}>
                  <option value="studio">Pencahayaan studio</option>
                  <option value="illustration">Ilustrasi editorial</option>
                </select></label>
              </> : <>
                <label>Prompt Gambar<textarea name="imagePrompt" rows={4} maxLength={MAX_PROMPT_CHARS} required disabled={generating} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Jelaskan gambar promosi" /></label>
                <label>Platform tujuan (opsional)<select name="platform" disabled={generating}>
                  <option value="">Umum</option><option>Instagram</option><option>TikTok</option><option>WhatsApp</option><option>Katalog</option>
                </select></label>
                <label>Gaya visual (opsional)<select name="style" disabled={generating}>
                  <option value="">Sesuai deskripsi</option><option>Foto produk</option><option>Minimalis</option><option>Ilustrasi</option>
                </select></label>
                <label>Ukuran Gambar<select name="imageSize" disabled={generating} value={size} onChange={(event) => setSize(event.target.value as ImageSize)}>{IMAGE_SIZE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              </>}
              {error && <div role="alert" className="auth-alert error m-0">{error}</div>}
              <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={generating} onClick={() => { setCreateOpen(false); createButtonRef.current?.focus(); }}>Batal</button><button type="submit" disabled={generating || (!offeringId && !prompt.trim())}>{generating ? "Membuat Gambar…" : "Buat Gambar"}</button></div>
            </form>
          </div>
        </div>}
        {archiveTarget && <div className="modal-backdrop">
          <div ref={archiveDialogRef} role="dialog" aria-modal="true" aria-label={`${archiveTarget.archived ? "Pulihkan" : "Arsipkan"} gambar`} className="modal-card">
            <h2>{archiveTarget.archived ? "Pulihkan" : "Arsipkan"} gambar</h2>
            <p>Gambar dan alasan perubahan disimpan secara lokal pada browser ini.</p>
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void handleArchive(); }}>
              <label>Alasan<textarea required maxLength={500} value={archiveReason} onChange={(event) => setArchiveReason(event.target.value)} /></label>
              {error && <div role="alert" className="auth-alert error m-0">{error}</div>}
              <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={archiveBusy} onClick={() => { setArchiveTarget(null); setError(""); archiveTriggerRef.current?.focus(); }}>Batal</button><button type="submit" disabled={archiveBusy || !archiveReason.trim()}>{archiveTarget.archived ? "Pulihkan" : "Arsipkan"}</button></div>
            </form>
          </div>
        </div>}
      </div>
    </Panel>
  );
}
