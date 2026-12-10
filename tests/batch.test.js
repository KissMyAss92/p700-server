import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBatch,
  cuttingDecision,
  MIN_AUTO_DOTS,
  MARGIN_DOTS,
  MAX_BATCH_BYTES,
} from "../web/batch.js";
const label = (dots = 300, tape = 12) => {
  const raster = new Uint8Array(dots * 16);
  raster[Math.floor(dots / 2) * 16 + 6] = 128;
  return { dots, tape, raster };
};
test("automatic trim compensates exactly for both device margins without scaling", () => {
  const labels = [label(300), label(350)],
    p = buildBatch(labels);
  assert.equal(p.mode, "automatic");
  assert.equal(p.pages.length, 2);
  assert.equal(p.pages[0].bytes / 16 + 2 * MARGIN_DOTS, 300);
  assert.deepEqual(
    p.raster.slice(0, p.pages[0].bytes),
    labels[0].raster.slice(14 * 16, -14 * 16),
  );
});
test("short labels keep every dot and switch the entire stack to manual strip", () => {
  const a = label(90),
    b = label(300),
    p = buildBatch([a, b]);
  assert.equal(p.mode, "manual");
  assert.equal(p.pages.length, 1);
  assert.equal(p.raster.length, (90 + 300 + 1) * 16);
  assert.equal(p.pages[0].labels, 2);
  assert.deepEqual(a.raster, label(90).raster);
});
test("exact automatic threshold is enforced without rounding up label sizes", () => {
  assert.equal(
    cuttingDecision([{ dots: MIN_AUTO_DOTS - 1, tape: 12 }], true).mode,
    "manual",
  );
  assert.equal(
    cuttingDecision([{ dots: MIN_AUTO_DOTS, tape: 12 }], true).mode,
    "automatic",
  );
});
test("manual boundaries are dashed only in printable band pins", () => {
  const p = buildBatch([label(90), label(100)], { automatic: false });
  for (const x of [0, 90, 190])
    for (let pin = 0; pin < 128; pin++) {
      const set = !!(p.raster[x * 16 + (pin >> 3)] & (0x80 >> (pin & 7)));
      assert.equal(
        set,
        pin >= 29 && pin < 99 && (pin - 29) % 8 < 4,
        `column ${x} pin ${pin}`,
      );
    }
});
test("manual guide toggle removes only added ink and keeps label lengths", () => {
  const labels = [label(90), label(100)],
    p = buildBatch(labels, { automatic: false, guides: false });
  assert.deepEqual(
    p.raster,
    new Uint8Array([...labels[0].raster, ...labels[1].raster]),
  );
});
test("auto trim never crops printed ink", () => {
  const l = label();
  l.raster[0] = 1;
  assert.throws(() => buildBatch([l]), /unbedruckten Rand/);
  assert.equal(buildBatch([l], { automatic: false }).mode, "manual");
});
test("large manual batches split only at label boundaries and respect feed margins", () => {
  const p = buildBatch([label(4000), label(4000), label(100)], {
    automatic: false,
  });
  assert.deepEqual(
    p.pages.map((x) => x.bytes / 16),
    [4001, 4101],
  );
  assert.deepEqual(
    p.pages.map((x) => x.labels),
    [1, 2],
  );
  assert.throws(
    () => buildBatch([label(7086)], { automatic: false }),
    /zu lang/,
  );
});
test("mixed tapes and oversized batches are rejected before a device request", () => {
  assert.throws(
    () => buildBatch([label(300, 12), label(300, 18)]),
    /Bandbreite/,
  );
  assert.throws(() => buildBatch([]), /leer/);
  assert.throws(
    () => buildBatch(Array.from({ length: 101 }, () => label())),
    /100/,
  );
  assert.throws(
    () => buildBatch(Array.from({ length: 30 }, () => label(7000))),
    /2 MB/,
  );
  assert.throws(
    () => buildBatch([{ ...label(), raster: new Uint8Array(2) }]),
    /Ungültiges/,
  );
});

test("HSe manual strips split at 500 mm and guides use HSe pins", () => {
  const hse = () => ({ ...label(1800, 18), material: "hse", mediaType: 3 });
  const p = buildBatch([hse(), hse()], { automatic: false });
  assert.equal(p.pages.length, 2);
  assert.ok(p.pages.every((page) => page.bytes / 16 + 28 <= 3543));
  assert.equal(p.raster[0], 0);
  assert.equal(p.raster[1] & 0xe0, 0); // pins 8..10 stay unprinted
  assert.throws(() => buildBatch([hse(), label(1800, 18)]), /Material/);
  assert.throws(
    () => buildBatch([{ ...hse(), ...label(3544, 18) }]),
    /Ungültiges/,
  );
});
