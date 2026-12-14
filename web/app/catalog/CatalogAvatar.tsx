"use client";

function getMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "PR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

export function CatalogAvatar({
  src,
  name,
  size = 38,
}: {
  src?: string;
  name: string;
  size?: number;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="rounded-lg object-cover border border-[var(--border)] shrink-0 bg-[var(--surface-elevated)]"
      />
    );
  }
  const fontSize = size >= 44 ? "14px" : "12px";
  return (
    <div
      aria-hidden="true"
      style={{ width: size, height: size, fontSize }}
      className="rounded-lg border border-[var(--primary-border)] bg-[var(--primary-subtle)] text-[var(--primary)] font-bold tracking-tight flex items-center justify-center shrink-0 select-none"
    >
      {getMonogram(name)}
    </div>
  );
}
