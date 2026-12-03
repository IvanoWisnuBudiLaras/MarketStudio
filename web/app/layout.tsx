import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@astryxdesign/core/astryx.css";
import "./style.css";
import { ThemeProvider } from "./theme";

export const metadata: Metadata = {
  title: "Business Studio | MarketStudio",
  description: "MarketStudio — Satu workspace untuk memahami, menjalankan, dan mengembangkan usaha UMKM.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" data-theme-preset="ocean-teal" data-theme-mode="light" suppressHydrationWarning>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
