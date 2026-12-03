import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@astryxdesign/core/astryx.css";
import "./style.css";
import { ThemeProvider } from "./theme";

export const metadata: Metadata = {
  title: "Business Studio | MarketStudio",
  description: "MarketStudio — Satu workspace untuk memahami, menjalankan, dan mengembangkan usaha UMKM.",
};

const THEME_BOOT_SCRIPT = `(function(){try{var m={"ocean-teal":"ocean-blue","warm-monochrome":"monochrome-coffee","pastel-playful":"pastel-bloom"};var p=localStorage.getItem("marketstudio.theme.preset");p=m[p]||p;if(p!=="ocean-blue"&&p!=="monochrome-coffee"&&p!=="pastel-bloom")p="ocean-blue";var a=localStorage.getItem("marketstudio.theme.mode");if(a!=="light"&&a!=="dark"&&a!=="system")a="light";var r=a==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):a;var d=document.documentElement;d.setAttribute("data-theme-preset",p);d.setAttribute("data-theme-mode",r);d.style.colorScheme=r;}catch(e){}})();`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" data-theme-preset="ocean-blue" data-theme-mode="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
