import { fieldError } from "./validation.js";
export const LINE_SCALES = { small: 0.75, normal: 1, large: 1.5 };
export const lineFormatActive = (format) =>
  !!format && format.enabled !== false;
export const LINE_KEYS = ["text", "backText", "fields"];

export function validateLineFormats(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Ungültige Zeilengestaltung.");
  for (const [key, format] of Object.entries(value)) {
    if (LINE_KEYS.includes(key) && format?.enabled === false) continue;
    if (
      !LINE_KEYS.includes(key) ||
      !format ||
      typeof format !== "object" ||
      !Array.isArray(format.styles) ||
      format.styles.length > 8193 ||
      typeof format.fit !== "boolean" ||
      !Number.isFinite(format.base) ||
      format.base < 1 ||
      format.base > 30
    )
      throw fieldError("Normalgröße: 1–30 mm erlaubt.", [`${key}.base`]);
    for (const [index, style] of format.styles.entries()) {
      if (
        !style ||
        typeof style !== "object" ||
        ![...Object.keys(LINE_SCALES), "custom"].includes(style.size) ||
        (style.bold !== null && typeof style.bold !== "boolean") ||
        (style.size === "custom" &&
          (!Number.isFinite(style.mm) || style.mm < 1 || style.mm > 30))
      )
        throw fieldError("Zeilengröße: 1–30 mm erlaubt.", [
          `${key}.${index}.size`,
        ]);
    }
  }
  return value;
}

export const defaultLineStyle = () => ({ size: "normal", bold: null });

// Keep unchanged leading/trailing lines attached to their styles. Splitting
// inherits the preceding style; merging keeps the first affected line's style.
export function reconcileLineStyles(before, after, styles) {
  const oldLines = String(before).split("\n"),
    newLines = String(after).split("\n");
  let first = 0,
    suffix = 0;
  while (
    first < oldLines.length &&
    first < newLines.length &&
    oldLines[first] === newLines[first]
  )
    first++;
  while (
    suffix < oldLines.length - first &&
    suffix < newLines.length - first &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  )
    suffix++;
  const oldMiddle = oldLines.length - first - suffix;
  return newLines.map((_, i) => {
    let source = i;
    if (i >= newLines.length - suffix)
      source = oldLines.length - (newLines.length - i);
    else if (i >= first)
      source = oldMiddle
        ? first + Math.min(i - first, oldMiddle - 1)
        : Math.max(0, first - 1);
    return { ...(styles[source] || defaultLineStyle()) };
  });
}

export function formatForRotation(format, text, rotation) {
  if (!format || rotation !== "stack") return format;
  let row = 0;
  const styles = [];
  for (const char of text) {
    const style = format.styles[row] || defaultLineStyle();
    styles.push(style);
    if (char === "\n") {
      styles.push(style);
      row++;
    }
  }
  return { ...format, styles };
}
