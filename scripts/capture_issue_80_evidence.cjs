// Capture visual acceptance evidence for Issue #80: Clean product UI without demo artifacts or issue numbers.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const [base, widthText, evidenceDir] = process.argv.slice(2);
const width = Number(widthText);
assert(base && [1440, 390].includes(width) && evidenceDir,
  "Usage: node scripts/capture_issue_80_evidence.cjs <local-url> <1440|390> <evidence-directory>");
assert.equal(new URL(base).hostname, "127.0.0.1", "Must target a local disposable server");

const heights = { 1440: 1000, 390: 844 };
const height = heights[width] || 900;

async function capture() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

  try {
    console.log(`Capturing Issue #80 clean UI evidence for viewport ${width}x${height}...`);
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));

    const el = selector => page.locator(selector);
    const visible = selector => el(selector).waitFor({ state: "visible" });
    const screenshot = async (filename, fullPage = true) => {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${evidenceDir}/${filename}`, fullPage, animations: "disabled" });
    };

    // 1. Initial Empty State
    await page.goto(`${base}/#ringkasan`);
    await visible("#ringkasanEmptyState");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Horizontal overflow at ${width}px`);
    assert(!(/\p{Extended_Pictographic}/u.test(await page.locator("body").innerText())), `Emoji detected at ${width}px`);

    // Verify banner demo is completely hidden
    assert(await el("#demoContextBanner").isHidden(), "Demo context banner must be hidden");

    // Verify sidebar has no pill badges (Aktif, Preview, Roadmap, Kosong)
    const sidebarHtml = await el("#appSidebar").innerHTML();
    assert(!sidebarHtml.includes("pill-roadmap"), "No pill-roadmap in sidebar");
    assert(!sidebarHtml.includes("pill-sim"), "No pill-sim in sidebar");
    assert(!sidebarHtml.includes("pill-active"), "No pill-active in sidebar");
    assert(!sidebarHtml.includes("nav-link-sub"), "No redundant nav-link-sub in sidebar");
    assert(sidebarHtml.includes("Profil &amp; Pengaturan") || sidebarHtml.includes("Profil & Pengaturan"), "Nav item must be Profil & Pengaturan");

    // Verify topbar has no Belum Ada Usaha badge
    const topbarText = await el(".top-bar").innerText();
    assert(!topbarText.includes("Belum Ada Usaha"), "Topbar must not contain Belum Ada Usaha badge");
    assert(!topbarText.includes("Kosong"), "Topbar must not contain Kosong badge");

    // Mobile touch targets check
    if (width === 390) {
      const undersized = await el("button:visible, .btn:visible, .mobile-nav-btn:visible, .nav-link:visible").evaluateAll(
        controls => controls.filter(control => {
          const { width, height } = control.getBoundingClientRect();
          return width < 44 || height < 44;
        }).map(control => control.textContent.trim())
      );
      assert.deepEqual(undersized, [], "Undersized controls on 390px mobile");
    }

    await screenshot(`empty-${width}.png`);

    // 2. Provision Toko Bahan Pangan data via API
    await page.evaluate(async (endpoint) => {
      const token = localStorage.getItem("marketstudio_session_token");
      const res = await fetch(`${endpoint}/v1/workspaces/demo`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ scenario_slug: "toko_bahan_pangan_v1" })
      });
      const data = await res.json();
      localStorage.setItem("marketstudio_active_workspace_id", data.item.workspace.workspace_id);
    }, base);

    // Reload page to reflect Toko Bahan Pangan
    await page.reload();
    await visible("#ringkasanPopulated");
    await visible("#kpiGrid .kpi:first-child");
    await page.waitForTimeout(400);

    // Verify exact expected Toko Bahan Pangan financials:
    // Omzet: Rp29.000, Laba kotor: Rp5.000, Arus kas bersih: -Rp91.000, Nilai persediaan: Rp96.000
    const kpiText = await el("#kpiGrid").innerText();
    assert.match(kpiText, /Arus kas bersih/, "Arus kas bersih KPI must be present");
    assert.match(kpiText, /91\.000/, "Net cash flow must be -Rp91.000");
    assert.match(kpiText, /Laba kotor/, "Laba kotor KPI must be present");
    assert.match(kpiText, /5\.000/, "Gross profit must be Rp5.000");
    assert.match(kpiText, /Omzet/, "Omzet KPI must be present");
    assert.match(kpiText, /29\.000/, "Revenue must be Rp29.000");
    assert.match(kpiText, /Nilai persediaan/, "Nilai persediaan KPI must be present");
    assert.match(kpiText, /96\.000/, "Inventory value must be Rp96.000");

    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Horizontal overflow populated at ${width}px`);
    await screenshot(`populated-${width}.png`);

    // 3. Check Intelligence Studio (Clean AI Business Review heading without issue numbers)
    if (width === 390) await el("#mobileMenuBtn").click();
    await el('#appSidebar [data-route="studio-intelligence"]').click();
    await visible("#aiReviewCard");
    const aiHeading = await el("#aiReviewCard h2").innerText();
    assert.equal(aiHeading.trim(), "AI Business Review", "Heading must be cleanly 'AI Business Review' without issue numbers");
    const aiText = await el("#view-intelligence").innerText();
    assert(!aiText.includes("#14/#40/#41"), "No issue numbers in Intelligence view");
    await screenshot(`intelligence-${width}.png`);

    // 4. Desktop Sidebar Collapsed (~64px icon rail)
    if (width >= 1200) {
      await el('#appSidebar [data-route="ringkasan"]').click();
      await visible("#ringkasanPopulated");
      const collapseBtn = el("#sidebarCollapseBtn");
      await collapseBtn.click();
      await page.waitForTimeout(300);
      assert.equal(await el("#appSidebar").evaluate(aside => aside.classList.contains("collapsed")), true);
      const sidebarWidth = await el("#appSidebar").evaluate(aside => aside.getBoundingClientRect().width);
      assert(Math.abs(sidebarWidth - 64) <= 4, `Sidebar width when collapsed must be ~64px, got ${sidebarWidth}`);
      await screenshot(`collapsed-${width}.png`);
      // Expand again
      await collapseBtn.click();
      await page.waitForTimeout(200);
    }

    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${width}px captured successfully!`);
  } finally {
    await browser.close();
  }
}

capture().catch(err => {
  console.error("CAPTURE FAILED:", err);
  process.exitCode = 1;
});
