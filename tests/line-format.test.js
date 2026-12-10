import test from "node:test";
import assert from "node:assert/strict";
import {
  reconcileLineStyles,
  formatForRotation,
  validateLineFormats,
} from "../web/line-format.js";
import { layout } from "../web/layout.js";
const big = { size: "large", bold: true },
  small = { size: "small", bold: false };
const format = { base: 3.5, fit: true, styles: [big, small] };

test("line styles follow edits, inserted/split and deleted/merged lines", () => {
  assert.deepEqual(reconcileLineStyles("A\nB", "A\nNew\nB", [big, small]), [
    big,
    big,
    small,
  ]);
  assert.deepEqual(reconcileLineStyles("AB\nC", "A\nB\nC", [big, small]), [
    big,
    big,
    small,
  ]);
  assert.deepEqual(reconcileLineStyles("A\nB", "AB", [big, small]), [big]);
  assert.deepEqual(reconcileLineStyles("A\nB", "B", [big, small]), [small]);
  assert.deepEqual(reconcileLineStyles("A\nB", "A\nBC", [big, small]), [
    big,
    small,
  ]);
});
test("style data is validated before renderer allocation", () => {
  assert.equal(validateLineFormats({ text: format }).text, format);
  for (const styles of [
    [{ size: "custom", mm: NaN, bold: null }],
    [{ size: "huge", bold: true }],
    [{ size: "custom", mm: 31, bold: false }],
  ])
    assert.throws(() => validateLineFormats({ text: { ...format, styles } }));
  assert.throws(() =>
    validateLineFormats({ text: { ...format, base: Infinity } }),
  );
});
test("wrap copies share styles, fields and flag back use their own styles", () => {
  const wrap = layout({
    type: "wrap",
    repeat: 3,
    lineFormats: { text: format },
  });
  assert.ok(wrap.cells.every((c) => c.lineFormat === format));
  const fields = layout({
    type: "faceplate",
    count: 2,
    lineFormats: { fields: format },
  });
  assert.deepEqual(
    fields.cells.map((c) => c.lineFormat.styles[0]),
    [big, small],
  );
  const flag = layout({
    type: "flag",
    sameBack: false,
    lineFormats: { text: format, backText: { ...format, styles: [small] } },
  });
  assert.deepEqual(flag.cells[1].lineFormat.styles, [small]);
});
test("stacked letters inherit their original paragraph style", () => {
  assert.deepEqual(formatForRotation(format, "AB\nC", "stack").styles, [
    big,
    big,
    big,
    big,
    small,
  ]);
});

test("disabled styles are retained but cannot affect layout or validation", () => {
  const disabled = { ...format, enabled: false, base: null };
  const p = layout({ text: "Example", lineFormats: { text: disabled } });
  assert.ok(p.cells.every((c) => !c.lineFormat));
  assert.deepEqual(p.model.lineFormats.text, disabled);
  assert.throws(
    () => layout({ lineFormats: { text: { ...disabled, enabled: true } } }),
    (error) => error.fields.includes("text.base"),
  );
});
