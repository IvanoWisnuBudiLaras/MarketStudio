"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock, LogIn, RefreshCw, SearchCheck, WifiOff } from "lucide-react";
import { ApiError, formatUserError } from "./client";

interface ErrorStateProps {
  error: unknown;
  title?: string;
  referenceId?: string;
  onRetry?: () => void;
  onReauth?: () => void;
  onCheckStatus?: () => void;
  onFocusInvalid?: () => void;
  retryLabel?: string;
  isWriteOperation?: boolean;
  className?: string;
}

export function ErrorState({
  error,
  title,
  referenceId,
  onRetry,
  onReauth,
  onCheckStatus,
  onFocusInvalid,
  retryLabel = "Coba Lagi",
  isWriteOperation = false,
  className = "",
}: ErrorStateProps) {
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  const apiErr = error instanceof ApiError ? error : undefined;
  const status = apiErr?.status;
  const initialRetryAfter = apiErr?.retryAfterSeconds ?? 0;
  const [remainingSeconds, setRemainingSeconds] = useState(initialRetryAfter);

  useEffect(() => {
    setRemainingSeconds(initialRetryAfter);
  }, [initialRetryAfter, error]);

  useEffect(() => {
    if (remainingSeconds <= 0) return;
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [remainingSeconds]);

  const resolvedRefId = referenceId ?? apiErr?.referenceId;
  const message = formatUserError(error);

  const resolvedTitle =
    title ||
    (isOffline
      ? "Koneksi Terputus"
      : status === 401
        ? "Sesi Tidak Valid"
        : status === 403
          ? "Akses Ditolak"
          : status === 422
            ? "Validasi Gagal"
            : status === 429
              ? "Terlalu Banyak Permintaan"
              : status === 503
                ? "Layanan Sementara Tidak Tersedia"
                : status === 504
                  ? "Status Operasi Belum Pasti"
                  : "Terjadi Kendala");

  const retryDisabled = remainingSeconds > 0;

  return (
    <div
      role="alert"
      className={`rounded-xl border border-red-200 bg-red-50/90 p-4 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100 ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true">
          {isOffline ? <WifiOff className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{resolvedTitle}</h3>
            {status ? (
              <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-xs font-medium text-red-800 dark:bg-red-900/60 dark:text-red-200">
                HTTP {status}
              </span>
            ) : null}
          </div>
          <p className="text-sm leading-relaxed opacity-90">{message}</p>
          {(status === 429 || status === 503) && remainingSeconds > 0 ? (
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-red-800 dark:text-red-200">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Tombol coba lagi aktif dalam {remainingSeconds} detik.
            </p>
          ) : null}
          {resolvedRefId ? (
            <p className="font-mono text-xs opacity-75">Ref ID: {resolvedRefId}</p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-2">
            {status === 401 ? (
              <button
                type="button"
                onClick={onReauth ?? (() => window.location.reload())}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 dark:border-red-800 dark:bg-red-950 dark:text-red-100 dark:hover:bg-red-900/60"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Masuk Kembali
              </button>
            ) : null}
            {status === 422 && onFocusInvalid ? (
              <button
                type="button"
                onClick={onFocusInvalid}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 dark:border-red-800 dark:bg-red-950 dark:text-red-100 dark:hover:bg-red-900/60"
              >
                Periksa Isian
              </button>
            ) : null}
            {status === 504 && onCheckStatus ? (
              <button
                type="button"
                onClick={onCheckStatus}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 dark:border-red-800 dark:bg-red-950 dark:text-red-100 dark:hover:bg-red-900/60"
              >
                <SearchCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Cek Status Transaksi
              </button>
            ) : null}
            {onRetry && !isWriteOperation && status !== 401 ? (
              <button
                type="button"
                disabled={retryDisabled}
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:bg-red-950 dark:text-red-100 dark:hover:bg-red-900/60"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {retryDisabled ? `${retryLabel} (${remainingSeconds}d)` : retryLabel}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
