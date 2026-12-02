# MarketStudio — Implementation Checklist (Master UI/UX Spec V2)

Referensi kontrak utama: `/home/ivano/Downloads/MarketStudio-Pi-Master-UIUX-Prompt.md`
Branch PR: `IvanoWisnuBudiLaras/dovekie` (PR #91)
Status yang digunakan: `PENDING`, `IN_PROGRESS`, `IMPLEMENTED`, `VERIFIED`, `BLOCKED`

| Domain | Requirement | Status | Bukti File & Baris Kode | Bukti Pengujian Aktual |
|---|---|---|---|---|
| **Baseline & Stack** | Next.js 16 / React 19 / TypeScript, FastAPI, PostgreSQL 17 Docker | `VERIFIED` | `docker-compose.yml`, `web/package.json` | Docker stack (`127.0.0.1:3103/8103/5435`) HTTP 200; `npm run typecheck` & `npm run build` PASS |
| **Authentication & Onboarding** | Split-screen login, registrasi NPWP wajib, HttpOnly cookie, onboarding adaptif, 1 usaha MVP | `VERIFIED` | `web/app/auth-onboarding.tsx`, `web/app/studio.tsx` | GitHub CI `V3 production slice` (`e2e/auth.spec.ts`) PASS |
| **Contextual Nested Navigation** | 6 Studio, submenu aktif max 2 tingkat, Pengaturan/Usaha Aktif/Profil di bawah, sembunyikan multi-workspace MVP | `VERIFIED` | `web/app/studio.tsx`, `web/app/style.css` (`.app-shell` 240px, `.studio-main` 32px) | Playwright lintas viewport `1440/1280/1024/768/390` px `overflow: false`, `Page errors: []` |
| **Adaptive Business Studio** | 6 submenu, adaptif barang/jasa/hybrid, sembunyikan persediaan untuk jasa murni, pisahkan FEFO dari costing | `VERIFIED` | `web/app/business-submenus.tsx`, `web/app/studio.tsx` | GitHub CI `V3 production slice` (`e2e/master-ux.spec.ts`, `e2e/business.spec.ts`) PASS |
| **Independent Bento Grid** | 4 KPI independen (26-36px tabular), grafik performa & arus kas, produk terlaris & perhatian, transaksi terbaru, AI ringkas | `VERIFIED` | `web/app/business-submenus.tsx`, `web/app/style.css` | GitHub CI `V3 production slice` & Playwright responsive check PASS |
| **Data Visualization** | Bedakan `0` valid vs `null`/unknown/empty/loading/error; tanpa `[0,0]` atau `null -> 0` | `VERIFIED` | `web/app/charts.tsx` (baris 91-101, 180), `web/app/business-submenus.tsx` (baris 401-404) | `npm run typecheck`, `npm run build`, dan Playwright PASS |
| **Global Design System** | Ocean Teal (`#071B2B/#167D8D/#B9E4E8/#EEEEEE`), Warm Monochrome (`#242424/#525252/#D6D3CD/#F5F2EB`), Pastel Playful (`#FFEFD2/#6AB0AF/#F5A89A/#FFF2A5`), WCAG AA | `VERIFIED` | `web/app/style.css` (baris 10-185), `web/app/theme.tsx` | `npm run build` & Playwright PASS |
| **Unified State & Error Handling** | Pertahankan `ApiError` (status, Ref ID, Retry-After), `formatUserError` Bahasa Indonesia, `ErrorState` reusable | `VERIFIED` | `web/app/client.ts` (baris 180-285), `web/app/error-state.tsx`, `web/app/studio.tsx` | `V3 production slice` (`e2e/business.spec.ts` validasi 422 `"Data penjualan tidak valid"`) PASS |
| **Specialized AI & Studio Lain** | Konsistensi 6 Studio dengan status ketersediaan jujur | `VERIFIED` | `web/app/other-studios.tsx`, `web/app/worksheet/editor.tsx` | `npm run typecheck` & `npm run build` PASS |
| **CI/CD & Security** | Seluruh required GitHub CI checks PASS tanpa melemahkan tes | `VERIFIED` | `.github/workflows/` | `gh pr checks 91`: `V3 production slice` PASS, `Build application and run test suite` PASS, `Repository checks` PASS |
