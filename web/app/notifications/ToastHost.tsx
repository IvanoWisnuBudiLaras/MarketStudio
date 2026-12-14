"use client";

import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useToast } from "./notification-store";

export function ToastHost() {
  const { toasts, dismissToast } = useToast();
  if (!toasts.length) return null;

  return (
    <div
      className="ms-toast-host"
      role="region"
      aria-label="Pemberitahuan sementara"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === "error"
            ? AlertCircle
            : toast.tone === "warning"
              ? AlertCircle
              : toast.tone === "info"
                ? Info
                : CheckCircle2;
        return (
          <div key={toast.id} className={`ms-toast ${toast.tone}`}>
            <Icon size={16} aria-hidden className="shrink-0" />
            <span className="ms-toast-msg">{toast.message}</span>
            <button
              type="button"
              className="ms-toast-close"
              aria-label="Tutup pemberitahuan"
              onClick={() => dismissToast(toast.id)}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
