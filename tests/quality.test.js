import test from "node:test";
import assert from "node:assert/strict";
import { monochromeImage } from "../web/quality.js";
import { defaults, layout, normalizeDesign } from "../web/layout.js";
import { SYMBOL_GROUPS } from "../web/symbols.js";

test("obsolete quality switches are removed from saved designs", () => {
  assert.equal(defaults().printQuality, undefined);
  assert.equal(
    layout({ printQuality: "legacy" }).model.printQuality,
    undefined,
  );
});
test("old attached symbols become editable text exactly once", () => {
  for (const type of [
    "standard",
    "wrap",
    "flag",
    "faceplate",
    "patch",
    "modules",
    "terminals",
  ]) {
    const m = normalizeDesign({
      type,
      symbol: "⚠",
      text: "Front",
      backText: "Back",
      sameBack: false,
      fields: "A\nB",
      count: 3,
    });
    assert.deepEqual(normalizeDesign(m), m);
    assert.equal(m.symbol, undefined);
    if (["faceplate", "patch", "modules", "terminals"].includes(type))
      assert.equal(m.fields, "⚠ A\n⚠ B\n⚠");
    else assert.equal(m.text, "⚠ Front");
    if (type === "flag") assert.equal(m.backText, "⚠ Back");
  }
  assert.equal(
    layout({ symbol: "⚡", sequence: true, prefix: "", start: 1 }).cells[0]
      .text,
    "⚡ 01",
  );
});
test("symbol catalog has named unique entries and categories", () => {
  const symbols = SYMBOL_GROUPS.flatMap((g) => g.symbols);
  assert.equal(SYMBOL_GROUPS.length, 7);
  assert.ok(symbols.length >= 200);
  assert.equal(new Set(symbols.map(([c]) => c)).size, symbols.length);
  assert.ok(symbols.every(([c, name]) => [...c].length === 1 && name.length));
});
test("legacy symbol on a numbered flag also survives on its separate back", () => {
  const p = layout({
    type: "flag",
    sequence: true,
    symbol: "⚠",
    sameBack: false,
    backText: "Back",
  });
  assert.equal(p.cells[0].text, "⚠ 01");
  assert.equal(p.cells[1].text, "⚠ Back");
  assert.deepEqual(normalizeDesign(p.model), p.model);
});
test("transparent images are composited onto white", () => {
  const pixels = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
  monochromeImage(pixels, 2, 1);
  assert.deepEqual([...pixels], [255, 255, 255, 255, 0, 0, 0, 255]);
});
test("dithering preserves binary pictures and approximates mid-gray density", () => {
  const binary = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < binary.length; i += 4) {
    binary[i] = binary[i + 1] = binary[i + 2] = (i / 4) % 3 ? 255 : 0;
    binary[i + 3] = 255;
  }
  assert.deepEqual(monochromeImage(binary.slice(), 16, 16, true), binary);
  const gray = new Uint8ClampedArray(32 * 32 * 4).fill(128);
  for (let i = 3; i < gray.length; i += 4) gray[i] = 255;
  const result = monochromeImage(gray, 32, 32, true);
  const black = result.filter((v, i) => i % 4 === 0 && v === 0).length;
  assert.ok(black > 480 && black < 544);
  assert.ok(result.every((v) => v === 0 || v === 255));
});
