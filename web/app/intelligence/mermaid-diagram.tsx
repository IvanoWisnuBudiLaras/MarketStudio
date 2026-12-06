"use client";

import { useEffect, useId, useState } from "react";

/** Render as an image so generated SVG never becomes executable document markup. */
export default function MermaidDiagram({ source }: { source: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [result, setResult] = useState<{ url?: string; error?: string }>({});

  useEffect(() => {
    let active = true;
    let url = "";
    setResult({});
    if (!source.trim()) return;
    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", maxTextSize: 8000, maxEdges: 100, suppressErrorRendering: true });
        await mermaid.parse(source);
        if (!active) return;
        const rendered = await mermaid.render(`marketstudio-${id}`, source);
        if (!active) return;
        url = URL.createObjectURL(new Blob([rendered.svg], { type: "image/svg+xml" }));
        setResult({ url });
      } catch {
        if (active) setResult({ error: "Diagram tidak valid atau tidak dapat ditampilkan." });
      }
    })();
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, source]);

  if (!source.trim()) return <p className="p-4 text-sm">Belum ada diagram.</p>;
  if (result.error) return <p role="alert" className="p-4 text-sm">{result.error}</p>;
  if (!result.url) return <p role="status" className="p-4 text-sm">Memuat diagram…</p>;
  return <img src={result.url} alt="Diagram Mermaid" className="max-w-full h-auto" />;
}
