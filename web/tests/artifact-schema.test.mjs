import test from "node:test";
import assert from "node:assert/strict";
import { artifactCell, extractMermaid, extractStructuredArtifact, parseArtifact } from "../app/intelligence/artifact-schema.ts";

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

test("only valid explicit Mermaid fences can be offered from chat", () => {
  assert.equal(extractMermaid("Tinjau:\n```mermaid\nflowchart LR\nA-->B\n```"), "flowchart LR\nA-->B");
  assert.equal(extractMermaid("```mermaid\nflowchart LR\nclick A https://example.com\n```"), null);
  assert.equal(extractMermaid("```html\n<script>bad</script>\n```"), null);
});

test("structured model artifacts accept only registered bounded data", () => {
  const fence = (payload) => `\`\`\`marketstudio-artifact\n${JSON.stringify(payload)}\n\`\`\``;
  assert.deepEqual(extractStructuredArtifact(fence({ type: "table", data: { columns: ["Nama"], rows: [["Beras"]] } })), {
    type: "table", columns: ["Nama"], rows: [["Beras"]],
  });
  assert.equal(extractStructuredArtifact(fence({ type: "html", data: { source: "<script>" } })), null);
  assert.equal(extractStructuredArtifact(fence({ type: "chart", data: { series: [{ label: "A", value: "bad" }] } })), null);
  assert.equal(extractStructuredArtifact(fence({ type: "form", data: { action: "delete_everything" } })), null);
  assert.equal(extractStructuredArtifact(fence({ type: "form", data: { action: "simulate_offering_price", discount: 101 } })), null);
  assert.equal(extractStructuredArtifact(fence({ type: "form", data: { action: "simulate_offering_price", offeringId: "../../other" } })), null);
  assert.equal(extractStructuredArtifact(fence({ type: "form", data: { action: "simulate_offering_price", price: 10000 } })).action, "simulate_offering_price");
  assert.equal(extractStructuredArtifact("```marketstudio-artifact\n{bad\n```"), null);
  assert.deepEqual(artifactCell("=1+1"), { v: "=1+1", t: 4 });
  assert.deepEqual(artifactCell(42), { v: 42, t: 2 });
});

test("diagram allowlist permits supported types and rejects executable markup and oversized input", () => {
  for (const source of ["flowchart LR\nA-->B", "sequenceDiagram\nA->>B: hi", "stateDiagram-v2\nA --> B", "erDiagram\nA ||--o{ B : has", "gantt\ntitle Jadwal"]) {
    assert.equal(parseArtifact("diagram", { source })?.type, "diagram");
  }
  for (const source of ["flowchart LR\nclick A https://example.com", "flowchart LR\nA[<script>bad</script>]", "%%{init: {}}%%\nflowchart LR\nA-->B", "flowchart LR\nA[" + "a".repeat(8000) + "]", "journey\ntitle no"]) {
    assert.equal(parseArtifact("diagram", { source }), null);
  }
});
