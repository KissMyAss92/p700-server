import test from "node:test";
import assert from "node:assert/strict";
import {
  layout,
  defaults,
  FORMATS,
  MIN_AUTO_DOTS,
  DOTS,
  crc32,
  packRaster,
  parseCsv,
  sequenceText,
} from "../web/layout.js";
test("all seven formats have bounded physical geometry", () => {
  for (const type of Object.keys(FORMATS)) {
    const p = layout({ ...defaults(), type });
    assert.ok(p.length >= 10 && p.length <= 1000, type);
    for (const c of p.cells) {
      assert.ok(c.x >= 0 && c.width > 0);
      assert.ok(c.x + c.width <= p.length + 0.001, type);
    }
  }
});
test("wrap length and blank overlap are distinct from repeated printable area", () => {
  const p = layout({
    ...defaults(),
    type: "wrap",
    diameter: 10,
    overlap: 7,
    repeat: 3,
    repeatGap: 1,
  });
  assert.ok(Math.abs(p.length - (Math.PI * 10 + 7)) < 1e-8);
  assert.equal(p.cells.length, 3);
  assert.equal(p.marks[0].width, 7);
  assert.ok(
    Math.abs(p.cells.at(-1).x + p.cells.at(-1).width - p.marks[0].x) < 1e-8,
  );
});
test("automatic cable wraps extend only the blank tail to the cutter minimum", () => {
  for (const sizeMode of ["diameter", "circumference"]) {
    for (const blankOverlap of [true, false]) {
      const model = {
        ...defaults(), type: "wrap", sizeMode, circumference: 15, blankOverlap,
      };
      const manual = layout({ ...model, cut: false });
      const auto = layout(model);
      assert.equal(auto.widthDots, MIN_AUTO_DOTS);
      assert.equal(auto.length, MIN_AUTO_DOTS / DOTS);
      assert.deepEqual(auto.cells, manual.cells);
      assert.equal(auto.model.overlap, 5);
      assert.equal(auto.marks[0].x + auto.marks[0].width, auto.length);
      assert.ok(manual.widthDots < MIN_AUTO_DOTS);
      assert.equal(layout({ ...model, sizeMode: "length", length: 20 }).length, 20);
    }
  }
});
test("flag keeps two faces separated by cable circumference", () => {
  const p = layout({
    ...defaults(),
    type: "flag",
    sizeMode: "circumference",
    circumference: 25,
    flagLength: 30,
    sameBack: false,
    backText: "Zurück",
  });
  assert.equal(p.length, 85);
  assert.equal(p.cells[1].x, 55);
  assert.equal(p.cells[1].text, "Zurück");
  assert.equal(p.cells[1].rotation, 180);
});
test("patch pitch uses field centres and an additional group gap", () => {
  const p = layout({
    ...defaults(),
    type: "patch",
    pitch: 20,
    cellWidth: 15,
    startOffset: 3,
    count: 4,
    groupSize: 2,
    groupGap: 8,
  });
  assert.deepEqual(
    p.cells.map((c) => c.x),
    [3, 23, 51, 71],
  );
  assert.equal(p.length, 86);
});
test("module widths vary while terminal pitch stays fixed", () => {
  const p = layout({
    ...defaults(),
    type: "modules",
    pitch: 18,
    widths: "1, 1, 2, 1",
    gap: 1,
  });
  assert.deepEqual(
    p.cells.map((c) => c.width),
    [17, 17, 35, 17],
  );
  assert.equal(p.length, 89);
  assert.deepEqual(
    layout({ ...defaults(), type: "terminals", pitch: 5.2 }).cells.map((c) =>
      Math.round(c.x * 10),
    ),
    [0, 52, 104, 156],
  );
});
test("custom faceplate widths must match the requested total length", () => {
  assert.equal(
    layout({
      ...defaults(),
      type: "faceplate",
      count: 2,
      length: 50,
      customWidths: "20,30",
    }).cells[1].width,
    30,
  );
  assert.throws(() =>
    layout({
      ...defaults(),
      type: "faceplate",
      count: 2,
      length: 50,
      customWidths: "20,40",
    }),
  );
});
test("invalid and oversized geometries fail before printing", () => {
  for (const change of [
    { tape: 17 },
    { type: "bad" },
    { length: NaN, autoLength: false },
    { length: 1001, autoLength: false },
    { type: "patch", cellWidth: 40, pitch: 18 },
    { type: "wrap", repeat: 500 },
    { type: "modules", widths: "1,1" },
    { padding: 10 },
    { lineSpacing: NaN },
    { minFont: 31 },
    { letterSpacing: -1 },
    { content: "invalid" },
    { backRotation: 45 },
  ])
    assert.throws(() => layout({ ...defaults(), ...change }));
});
test("raster maps feed columns and margin pins exactly, MSB first", () => {
  const rgba = new Uint8ClampedArray(2 * 24 * 4).fill(255);
  for (const [x, y] of [
    [0, 0],
    [0, 23],
    [1, 8],
  ]) {
    const i = (y * 2 + x) * 4;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
  }
  const data = packRaster(rgba, 2, 24, 52);
  assert.equal(data.length, 32);
  assert.equal(data[6], 8);
  assert.equal(data[9], 16);
  assert.equal(data[16 + 7], 8);
  assert.equal(
    data.reduce((a, b) => a + (b !== 0), 0),
    3,
  );
});
test("CRC32 uses IEEE polynomial shared with firmware", () =>
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926));
test("CSV supports quoted multiline content and semicolon lists", () => {
  assert.deepEqual(parseCsv('"A\nB",1\r\n"C""D",2\r\n'), [
    ["A\nB", "1"],
    ['C"D', "2"],
  ]);
  assert.deepEqual(parseCsv("LAN 01;1\nLAN 02;2"), [
    ["LAN 01", "1"],
    ["LAN 02", "2"],
  ]);
  assert.throws(() => parseCsv('"broken'));
});
test("sequence preserves prefix, step, padding and suffix", () =>
  assert.equal(
    sequenceText(
      {
        ...defaults(),
        start: 3,
        step: 2,
        prefix: "LAN-",
        suffix: "A",
        digits: 3,
      },
      4,
    ),
    "LAN-011A",
  ));

test("manual font size is independent of the inactive automatic minimum", () => {
  const p = layout({ ...defaults(), autoFont: false, fontSize: 1, minFont: 2 });
  assert.equal(p.model.fontSize, 1);
});

test("HSe uses 106 centred pins at 17.7 mm and limits length", () => {
  const input = {
    ...defaults(),
    tape: 18,
    mediaType: 0x11,
    autoLength: false,
    length: 50,
  };
  for (const m of [input, { ...input, mediaType: 3, material: "hse" }]) {
    const p = layout(m);
    assert.equal(p.pins, 106);
    assert.equal(p.offset, 11);
    assert.equal(p.physical, 17.7);
  }
  assert.equal(layout({ ...input, mediaType: 3 }).pins, 112);
  assert.throws(() => layout({ ...input, length: 501 }), /500 mm/);
  assert.throws(() => layout({ ...input, tape: 4 }), /Bandbreite/);
});
test("flag converts a wrap's fixed length to the existing cable circumference", () => {
  const draft = { type: "flag", sizeMode: "length", length: 37, circumference: 21 };
  const p = layout(draft);
  assert.equal(p.model.sizeMode, "circumference");
  assert.equal(p.marks[0].width, 21);
  assert.equal(draft.sizeMode, "length");
});
test("hidden dimensions do not block a different field format", () => {
  const widths = "1,x,1,1";
  assert.throws(() => layout({ type: "modules", widths }), /Module pro Gerät/);
  assert.equal(layout({ type: "patch", widths, gap: -1 }).length, 70);
  assert.equal(layout({ type: "terminals", widths, pitch: 5.2 }).length, 20.8);
  assert.equal(layout({ type: "faceplate", groupSize: -1, startOffset: -1 }).length, 50);
});
