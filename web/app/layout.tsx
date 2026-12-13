import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@astryxdesign/core/astryx.css";
import "./style.css";
import { ThemeProvider } from "./theme";
import { ToastProvider } from "./notifications/notification-store";
import { ToastHost } from "./notifications/ToastHost";

export const metadata: Metadata = {
  title: "MarketStudio — Ruang Kerja Usaha UMKM",
  description: "MarketStudio — Satu ruang kerja untuk mengelola katalog, transaksi, persediaan, laporan keuangan, dan analisis usaha UMKM.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

const THEME_BOOT_SCRIPT = `(function(){try{var pth=window.location.pathname||"/";var isDash=pth==="/app"||pth.indexOf("/app/")===0||pth==="/worksheet"||pth.indexOf("/worksheet/")===0||pth==="/admin"||pth.indexOf("/admin/")===0;var d=document.documentElement;d.setAttribute("data-theme-preset","ocean-blue");if(!isDash){d.setAttribute("data-theme-mode","light");d.style.colorScheme="light";return;}var a=localStorage.getItem("marketstudio.theme.mode");if(a!=="light"&&a!=="dark"&&a!=="system")a="light";var r=a==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):a;d.setAttribute("data-theme-mode",r);d.style.colorScheme=r;}catch(e){}})();`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" data-theme-preset="ocean-blue" data-theme-mode="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <ToastProvider>
            {children}
            <ToastHost />
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
