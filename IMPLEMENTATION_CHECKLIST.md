# MarketStudio — Implementation Checklist (Master UI/UX Spec)

Referensi kontrak utama: `/home/ivano/Downloads/MarketStudio-Pi-Master-UIUX-Prompt.md`
Branch PR: `IvanoWisnuBudiLaras/dovekie` (PR #91)

## P0 — Wajib Lulus

- [x] **Baseline & Stack**:
  - Bukti: `docker-compose.yml`, `web/package.json` (Next.js 16.4.6, React 19.3.1, TypeScript 7.0.2), `app/` (FastAPI + PostgreSQL 17).
  - Uji: Docker stack terisolasi (`http://127.0.0.1:3103` / `8103` / `5435`) merespons HTTP 200.
- [x] **Design Tokens & Tema**:
  - Ocean Teal (`#071B2B`, `#167D8D`, `#B9E4E8`, `#EEEEEE`): `web/app/style.css` (`[data-theme-preset="ocean-teal"]`), `web/app/theme.tsx`.
  - Warm Monochrome (`#242424`, `#525252`, `#D6D3CD`, `#F5F2EB`): `web/app/style.css` (`[data-theme-preset="warm-monochrome"]`), `web/app/theme.tsx`.
  - Pastel Playful (`#FFEFD2`, `#6AB0AF`, `#F5A89A`, `#FFF2A5`, `#FFFFFF`) dengan kontras WCAG AA (`--brand: #2F6F6E`, `--sidebar-active-bg: #2F6F6E`) & panel AI Dark Mode non-biru: `web/app/style.css` (`[data-theme-preset="pastel-playful"]`), `web/app/theme.tsx`.
  - Light / Dark / System Mode dengan persistensi `localStorage`: `web/app/theme.tsx`.
- [x] **Authentication & Onboarding**:
  - Bukti: `web/app/auth-onboarding.tsx` (split-screen login, registrasi dengan NPWP wajib, onboarding adaptif).
  - Uji: GitHub CI `V3 production slice` (`e2e/auth.spec.ts`) PASS.
- [x] **App Shell & Navigasi**:
  - Bukti: `web/app/style.css` (`.app-shell` sidebar desktop `240px`, `.studio-main` padding desktop `32px`), `web/app/studio.tsx` (6 Studio, Usaha Aktif di bawah).
  - Uji: Playwright lintas viewport (`1440`, `1280`, `1024`, `768`, `390` px) `overflow: false`, `Page errors: []`.
- [x] **Data Visualization (Null-safe)**:
  - Bukti: `web/app/charts.tsx` (baris 91-101, 180: tidak mengkoersi `gross_profit_idr: null` menjadi `0`), `web/app/business-submenus.tsx` (baris 401-404: tidak memakai fallback `[0, 0]`).
- [x] **Unified Error Handling System**:
  - Bukti: `web/app/client.ts` (`ApiError` menyimpan `retryAfterSeconds` & `referenceId`; `formatUserError` memetakan `400..504` ke Bahasa Indonesia sambil mempertahankan pesan validasi backend), `web/app/error-state.tsx` (`ErrorState` dengan `role="alert"`, countdown `Retry-After`, recovery action `401`/`422`/`504`), `web/app/studio.tsx` (merender `<ErrorState />`).
- [x] **Verifikasi Build & CI**:
  - `npm run typecheck` & `npm run build` di `web/`: PASS.
  - GitHub CI PR #91 (`V3 production slice`, `Build application and run test suite`, `Repository checks`): PASS.
