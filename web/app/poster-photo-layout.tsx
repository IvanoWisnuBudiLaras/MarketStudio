"use client";

import { useEffect, useRef, useState } from "react";

export type PhotoLayout = { position: string; scale: number; x?: number; y?: number };
export type LayerName = "title" | "headline" | "caption" | "price" | "cta" | "background" | "photo";
export type LayerEntry = { x: number; y: number; scale: number; width?: number; height?: number };
export type LayerLayout = Partial<Record<LayerName, LayerEntry>>;

export const LAYER_DEFAULTS: Record<LayerName, Required<LayerEntry>> = {
  title: { x: 6, y: 15, scale: 100, width: 88, height: 10 },
  headline: { x: 6, y: 24, scale: 100, width: 88, height: 8 },
  caption: { x: 6, y: 75, scale: 100, width: 88, height: 12 },
  price: { x: 6, y: 67, scale: 100, width: 39, height: 10 },
  cta: { x: 48, y: 67, scale: 100, width: 46, height: 10 },
  background: { x: 7, y: 33, scale: 100, width: 87, height: 32 },
  photo: { x: 9, y: 35, scale: 100, width: 83, height: 30 },
};

export const LAYER_LABELS: Record<LayerName, string> = {
  title: "Judul",
  headline: "Headline",
  caption: "Caption",
  price: "Harga / Diskon",
  cta: "Ajakan Bertindak",
  photo: "Foto Produk",
  background: "Latar AI",
};

type DraftLayers = {
  title: string;
  headline: string;
  caption: string;
  price_label: string;
  cta_text: string;
  background_asset_id: string;
  photo_position: string;
  photo_scale: string;
  photo_x: string;
  photo_y: string;
  layer_layout: LayerLayout;
};

function sanitizeEntry(entry: LayerEntry): LayerEntry {
  const clean: LayerEntry = {
    x: Math.max(0, Math.min(100, Math.round(entry.x))),
    y: Math.max(0, Math.min(100, Math.round(entry.y))),
    scale: Math.max(50, Math.min(150, Math.round(entry.scale))),
  };
  if (typeof entry.width === "number") {
    clean.width = Math.max(20, Math.min(100, Math.round(entry.width)));
  }
  if (typeof entry.height === "number") {
    clean.height = Math.max(10, Math.min(100, Math.round(entry.height)));
  }
  return clean;
}

export function PosterDraftLayers({
  draft,
  backgrounds,
  onPreview,
  previewBusy,
  selectedLayer: controlledLayer,
  onSelectLayer,
  externalLayerUpdate,
  onLayerStateChange,
}: {
  draft: {
    title: string;
    headline: string;
    caption: string;
    price_label?: string;
    cta_text?: string;
    asset_source?: string;
    background_asset_id?: string;
    photo_layout?: PhotoLayout;
    layer_layout?: LayerLayout | null;
  };
  backgrounds: { asset_id: string; title: string }[];
  onPreview: (changes: Record<string, unknown>) => void;
  previewBusy: boolean;
  selectedLayer?: LayerName;
  onSelectLayer?: (layer: LayerName) => void;
  externalLayerUpdate?: { seq: number; layer: LayerName; entry: LayerEntry } | null;
  onLayerStateChange?: (layers: LayerLayout) => void;
}) {
  const [history, setHistory] = useState(() => {
    const layout = draft.photo_layout ?? { position: "center", scale: 100 };
    const initial: DraftLayers = {
      title: draft.title,
      headline: draft.headline,
      caption: draft.caption,
      price_label: draft.price_label ?? "",
      cta_text: draft.cta_text ?? "",
      background_asset_id: draft.background_asset_id ?? "",
      photo_position: layout.position,
      photo_scale: String(layout.scale),
      photo_x: String(layout.x ?? 50),
      photo_y: String(layout.y ?? 50),
      layer_layout: draft.layer_layout ?? {},
    };
    return { entries: [initial], index: 0 };
  });
  const current = history.entries[history.index];
  const [internalLayer, setInternalLayer] = useState<LayerName>("headline");
  const selectedLayer = controlledLayer ?? internalLayer;
  const setSelectedLayer = onSelectLayer ?? setInternalLayer;
  const lastExtSeq = useRef(0);

  function change(field: keyof DraftLayers, value: string | LayerLayout) {
    setHistory(({ entries, index }) => {
      if (entries[index][field] === value) return { entries, index };
      const next = { ...entries[index], [field]: value };
      const updated = [...entries.slice(Math.max(0, index - 98), index + 1), next];
      return { entries: updated, index: updated.length - 1 };
    });
  }

  useEffect(() => {
    onLayerStateChange?.(current.layer_layout);
  }, [current.layer_layout, onLayerStateChange]);

  useEffect(() => {
    if (!externalLayerUpdate || externalLayerUpdate.seq === lastExtSeq.current) return;
    lastExtSeq.current = externalLayerUpdate.seq;
    const clean = sanitizeEntry(externalLayerUpdate.entry);
    change("layer_layout", {
      ...current.layer_layout,
      [externalLayerUpdate.layer]: clean,
    });
  });

  function undo() {
    setHistory((value) => ({ ...value, index: Math.max(0, value.index - 1) }));
  }

  function redo() {
    setHistory((value) => ({ ...value, index: Math.min(value.entries.length - 1, value.index + 1) }));
  }

  const activeLayerValues: Required<LayerEntry> = {
    ...LAYER_DEFAULTS[selectedLayer],
    ...(current.layer_layout[selectedLayer] ?? {}),
  };

  function updateAxis(axis: keyof LayerEntry, rawVal: number) {
    const updated = sanitizeEntry({ ...activeLayerValues, [axis]: rawVal });
    change("layer_layout", { ...current.layer_layout, [selectedLayer]: updated });
  }

  return (
    <div
      className="grid gap-2.5"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
        }
      }}
    >
      <label>Judul draft<input name="title" required maxLength={120} value={current.title} onChange={(event) => change("title", event.target.value)} /></label>
      <label>Headline poster<input name="headline" required maxLength={140} value={current.headline} onChange={(event) => change("headline", event.target.value)} /></label>
      <label>Caption<textarea name="caption" rows={3} maxLength={600} value={current.caption} onChange={(event) => change("caption", event.target.value)} /></label>
      <label>Harga atau diskon<input name="price_label" maxLength={60} placeholder="Contoh: Rp 18.000 · Diskon 20%" value={current.price_label} onChange={(event) => change("price_label", event.target.value)} /></label>
      <label>Ajakan bertindak<input name="cta_text" maxLength={80} placeholder="Contoh: Pesan Sekarang" value={current.cta_text} onChange={(event) => change("cta_text", event.target.value)} /></label>
      <fieldset
        className="grid gap-2.5 rounded-xl border border-[var(--border)] p-3 bg-[var(--surface-elevated)]"
        onKeyDown={(event) => {
          if ((event.target as HTMLElement)?.tagName === "INPUT" && (event.target as HTMLInputElement).type === "range") return;
          const step = event.shiftKey ? 5 : 1;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            updateAxis("x", activeLayerValues.x - step);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            updateAxis("x", activeLayerValues.x + step);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            updateAxis("y", activeLayerValues.y - step);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            updateAxis("y", activeLayerValues.y + step);
          }
        }}
      >
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">Atur posisi dan ukuran layer</legend>
        <label>Layer<select value={selectedLayer} onChange={(event) => setSelectedLayer(event.target.value as LayerName)}>
          <option value="title">Judul</option><option value="headline">Headline</option><option value="caption">Caption</option>
          <option value="price">Harga atau diskon</option><option value="cta">Ajakan bertindak</option>
          <option value="photo">Foto produk</option>
          {draft.asset_source === "catalog_photo" && <option value="background">Latar</option>}
        </select></label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-xs">
            Mendatar ({activeLayerValues.x}%)
            <input type="range" min={0} max={100} value={activeLayerValues.x} onChange={(e) => updateAxis("x", Number(e.target.value))} />
          </label>
          <label className="text-xs">
            Tegak ({activeLayerValues.y}%)
            <input type="range" min={0} max={100} value={activeLayerValues.y} onChange={(e) => updateAxis("y", Number(e.target.value))} />
          </label>
          <label className="text-xs">
            Lebar ({activeLayerValues.width}%)
            <input type="range" min={20} max={100} value={activeLayerValues.width} onChange={(e) => updateAxis("width", Number(e.target.value))} />
          </label>
          <label className="text-xs">
            Tinggi ({activeLayerValues.height}%)
            <input type="range" min={10} max={100} value={activeLayerValues.height} onChange={(e) => updateAxis("height", Number(e.target.value))} />
          </label>
        </div>
        <label className="text-xs">
          Skala Teks / Layer ({activeLayerValues.scale}%)
          <input type="range" min={50} max={150} value={activeLayerValues.scale} onChange={(e) => updateAxis("scale", Number(e.target.value))} />
        </label>
        <p className="text-[11px] text-[var(--text-secondary)] m-0">Geser atau ubah ukuran langsung di kanvas pratinjau, atau gunakan panah keyboard.</p>
        <button type="button" className="btn-secondary text-xs" disabled={!current.layer_layout[selectedLayer]} onClick={() => {
          const next = { ...current.layer_layout };
          delete next[selectedLayer];
          change("layer_layout", next);
        }}>Kembalikan posisi layer</button>
        <input type="hidden" name="layer_layout" value={JSON.stringify(current.layer_layout)} />
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="text-xs font-semibold">Layer gambar</legend>
        <label>Posisi<select name="photo_position" value={current.photo_position} onChange={(event) => change("photo_position", event.target.value)}>
          <option value="left">Kiri</option><option value="center">Tengah</option><option value="right">Kanan</option><option value="free">Bebas</option>
        </select></label>
        <label>Skala (%)<input name="photo_scale" type="number" min={50} max={100} step={1} required value={current.photo_scale}
          onChange={(event) => change("photo_scale", event.target.value)} /></label>
        {current.photo_position === "free" && <>
          <label>Geser mendatar (%)<input name="photo_x" type="range" min={0} max={100} value={current.photo_x}
            onChange={(event) => change("photo_x", event.target.value)} /><output>{current.photo_x}%</output></label>
          <label>Geser tegak (%)<input name="photo_y" type="range" min={0} max={100} value={current.photo_y}
            onChange={(event) => change("photo_y", event.target.value)} /><output>{current.photo_y}%</output></label>
        </>}
      </fieldset>
      {draft.asset_source === "catalog_photo" && <label>Layer latar
        <select name="background_asset_id" value={current.background_asset_id} onChange={(event) => change("background_asset_id", event.target.value)}>
          <option value="">Tanpa latar AI</option>
          {backgrounds.map((asset) => <option key={asset.asset_id} value={asset.asset_id}>{asset.title} · {asset.asset_id.slice(-6)}</option>)}
        </select>
      </label>}
      <button type="button" className="btn-secondary text-xs" disabled={previewBusy} onClick={() => onPreview({
        title: current.title, headline: current.headline, caption: current.caption,
        price_label: current.price_label, cta_text: current.cta_text,
        ...(draft.asset_source === "catalog_photo" ? { background_asset_id: current.background_asset_id || null } : {}),
        photo_layout: { position: current.photo_position, scale: Number(current.photo_scale),
          ...(current.photo_position === "free" ? { x: Number(current.photo_x), y: Number(current.photo_y) } : {}) },
        layer_layout: current.layer_layout,
      })}>{previewBusy ? "Menyiapkan pratinjau…" : "Pratinjau perubahan"}</button>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary text-xs" disabled={history.index === 0} onClick={undo}>Urungkan perubahan layer</button>
        <button type="button" className="btn-secondary text-xs" disabled={history.index >= history.entries.length - 1} onClick={redo}>Ulangi perubahan layer</button>
      </div>
    </div>
  );
}
