import test from "node:test";
import assert from "node:assert/strict";
import { csvField } from "../app/worksheet/csv.ts";

test("CSV fields quote text and neutralize formula prefixes, including leading whitespace", () => {
  assert.equal(csvField('hello, "world"'), '"hello, ""world"""');
  assert.equal(csvField("=1+1"), '"\'=1+1"');
  assert.equal(csvField("  =1+1"), '"\'  =1+1"');
  assert.equal(csvField("\tdata"), '"\'\tdata"');
  assert.equal(csvField("\n@cmd"), '"\'\n@cmd"');
  assert.equal(csvField("＝1+1"), '"\'＝1+1"');
  assert.equal(csvField("Beras"), '"Beras"');
  assert.equal(csvField(-100), '"-100"');
});
