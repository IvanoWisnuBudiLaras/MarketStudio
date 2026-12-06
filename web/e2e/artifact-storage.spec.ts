import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "@playwright/test";

test("artifact transactions preserve saved tabs across partition changes, quota and abort", async ({ page }) => {
  const source = stripTypeScriptTypes(readFileSync("app/intelligence/storage.ts", "utf8"));
  await page.route("https://storage.marketstudio.test/**", (route) => {
    if (route.request().url().endsWith("/storage.js")) {
      return route.fulfill({ contentType: "text/javascript", body: source });
    }
    return route.fulfill({ contentType: "text/html", body: "<title>Isolated storage test</title>" });
  });
  await page.goto("https://storage.marketstudio.test/");
  const result = await page.evaluate(async () => {
    const storage = await import(new URL("/storage.js", location.origin).href) as typeof import("../app/intelligence/storage");
    const a = storage.getArtifactPartitionKey("a", "workspace-one")!;
    const b = storage.getArtifactPartitionKey("b", "workspace-one")!;
    const otherWorkspace = storage.getArtifactPartitionKey("a", "workspace-two")!;
    const first = { id: "diagram", type: "diagram" as const, title: "Original", data: {} };
    const replacement = { ...first, title: "Unsaved" };
    const errorName = async (request: Promise<unknown>) => request.then(() => "unexpected success", (error) => error.name);
    await storage.saveWorkspaceTabs(a, [first]);
    const ownArtifact = { ...first, accountKey: a, updatedAt: new Date().toISOString() };
    await storage.saveArtifact(ownArtifact);
    const wrongPartition = await errorName(storage.saveArtifact({ ...ownArtifact, accountKey: b }));

    const realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => { throw new DOMException("Storage is full", "QuotaExceededError"); };
    const quota = await errorName(storage.saveWorkspaceTabs(a, [replacement]));
    IDBObjectStore.prototype.put = function (value, key) {
      const request = realPut.call(this, value, key);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    const aborted = await errorName(storage.saveWorkspaceTabs(a, [replacement]));
    IDBObjectStore.prototype.put = realPut;

    const controller = new AbortController();
    const staleRead = storage.loadWorkspaceTabs(a, controller.signal);
    const loggedOutSave = storage.saveWorkspaceTabs(a, [replacement], controller.signal);
    controller.abort();
    return {
      quota, aborted, wrongPartition,
      staleRead: await errorName(staleRead),
      loggedOutSave: await errorName(loggedOutSave),
      firstTitle: (await storage.loadWorkspaceTabs(a))[0]?.title,
      bCount: (await storage.loadWorkspaceTabs(b)).length,
      otherCount: (await storage.loadWorkspaceTabs(otherWorkspace)).length,
      bArtifactCount: (await storage.listArtifacts(b)).length,
    };
  });
  expect(result).toEqual({
    quota: "QuotaExceededError", aborted: "Error", wrongPartition: "Error",
    staleRead: "AbortError", loggedOutSave: "AbortError",
    firstTitle: "Original", bCount: 0, otherCount: 0, bArtifactCount: 0,
  });
});
