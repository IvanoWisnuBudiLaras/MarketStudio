import { expect, type Page } from "@playwright/test";

export const accountSwitcher = (page: Page) => page.getByRole("button", { name: /^Akun dan pengalih usaha\b/ });
export const businessNavigation = (page: Page) => page.getByRole("navigation", { name: "Menu utama aplikasi", exact: true });

export async function submitRegistration(page: Page) {
  await page.getByRole("button", { name: "Selanjutnya", exact: true }).click();
  await page.getByRole("radio", { name: /Kedai Kopi & Minuman/ }).click();
  await page.getByRole("button", { name: "Selanjutnya", exact: true }).click();
  await page.getByRole("button", { name: "Buat Akun", exact: true }).click();
}

export async function signOut(page: Page) {
  await accountSwitcher(page).click();
  await page.getByRole("menuitem", { name: "Keluar", exact: true }).click();
}

async function listWorkspaces(page: Page): Promise<{ workspace_id: string; name: string }[]> {
  const response = await page.request.get(new URL("/api/workspaces", page.url()).href);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).items;
}

export async function activeWorkspaceId(page: Page) {
  await accountSwitcher(page).click();
  const selected = page.getByRole("menuitemradio", { checked: true });
  const name = (await selected.innerText()).trim();
  await page.keyboard.press("Escape");
  const workspace = (await listWorkspaces(page)).find((item) => item.name === name);
  expect(workspace, name).toBeDefined();
  return workspace!.workspace_id;
}

export async function selectWorkspace(page: Page, id: string) {
  await expect(accountSwitcher(page)).toBeVisible();
  const workspace = (await listWorkspaces(page)).find((item) => item.workspace_id === id);
  expect(workspace, id).toBeDefined();
  await accountSwitcher(page).click();
  await page.getByRole("menuitemradio", { name: workspace!.name, exact: true }).click();
  await expect(accountSwitcher(page)).toContainText(workspace!.name);
}

export async function workspaceIdByName(page: Page, name: string) {
  const workspace = (await listWorkspaces(page)).find((item) => item.name === name);
  expect(workspace, name).toBeDefined();
  return workspace!.workspace_id;
}

export async function createWorkspace(page: Page, name: string) {
  await accountSwitcher(page).click();
  await page.getByRole("menuitem", { name: "Tambah Usaha Baru", exact: true }).click();
  const tour = page.getByRole("dialog", { name: /^Panduan interaktif:/ });
  if (await tour.isVisible()) await tour.getByRole("button", { name: "Lewati", exact: true }).click();
  await page.getByRole("button", { name: "Akun Pribadi", exact: true }).click();
  await page.getByLabel("Nama usaha", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Buat ruang kerja" }).click();
  await expect.poll(async () => (await listWorkspaces(page)).some((item) => item.name === name)).toBe(true);
  const id = await workspaceIdByName(page, name);
  await selectWorkspace(page, id);
  return id;
}
