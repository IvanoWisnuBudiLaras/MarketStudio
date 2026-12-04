import test from "node:test";
import assert from "node:assert/strict";
import { parseArtifact } from "../app/intelligence/artifact-schema.ts";

test("artifact data is bounded and type checked before rendering", () => {
  assert.deepEqual(parseArtifact("table", { columns: ["A"], rows: [[1], ["value"]] }), {
    type: "table", columns: ["A"], rows: [[1], ["value"]],
  });
  assert.equal(parseArtifact("table", { columns: ["A"], rows: [[{ dangerous: true }]] }), null);
  assert.equal(parseArtifact("spreadsheet", { rows: Array(501).fill([]) }), null);
  assert.equal(parseArtifact("chart", { series: [{ label: "A", value: Infinity }] }), null);
  assert.equal(parseArtifact("chart", { chartKind: "unknown" }), null);
  assert.equal(parseArtifact("html", { source: "<script>" }), null);
});

test("diagram allowlist permits supported types and rejects executable markup and oversized input", () => {
  for (const source of ["flowchart LR\nA-->B", "sequenceDiagram\nA->>B: hi", "stateDiagram-v2\nA --> B", "erDiagram\nA ||--o{ B : has", "gantt\ntitle Jadwal"]) {
    assert.equal(parseArtifact("diagram", { source })?.type, "diagram");
  }
  for (const source of ["flowchart LR\nclick A https://example.com", "flowchart LR\nA[<script>bad</script>]", "%%{init: {}}%%\nflowchart LR\nA-->B", "flowchart LR\nA[" + "a".repeat(8000) + "]", "journey\ntitle no"]) {
    assert.equal(parseArtifact("diagram", { source }), null);
  }
});
