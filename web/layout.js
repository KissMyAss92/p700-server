import { validateLineFormats, lineFormatActive } from "./line-format.js";
import { fieldError, parameterFields } from "./validation.js";
// Dimensions are millimetres; the renderer alone converts to printer dots.
export const DPI = 180,
  DOTS = DPI / 25.4;
export const MARGIN_DOTS = 14,
  MIN_AUTO_DOTS = Math.ceil(24.5 * DOTS);
export const FORMATS = {
  standard: ["Standard", "Geräte, Schubladen und freie Beschriftungen"],
  wrap: ["Umlauf", "Wiederholte Beschriftung rund ums Kabel"],
  faceplate: ["Frontplatte", "Felder innerhalb einer festen Gesamtlänge"],
  flag: ["Fahne", "Zwei Seiten mit einem freien Kabelbereich"],
  patch: ["Patchpanel", "Beschriftung im Abstand deiner Anschlüsse"],
  modules: ["Verteiler", "Geräte mit unterschiedlichen Modulbreiten"],
  terminals: ["Klemmleiste", "Schmale Felder und fortlaufende Nummern"],
};
export const TAPES = {
  4: [24, 52, 3.5],
  6: [32, 48, 6],
  9: [50, 39, 9],
  12: [70, 29, 12],
  18: [112, 8, 18],
  24: [128, 0, 24],
};
// Brother P700 raster reference v1.11, p. 21: HSe has a smaller print area.
export const HSE_TAPES = {
  6: [28, 50, 5.8],
  9: [48, 40, 8.8],
  12: [66, 31, 11.7],
  18: [106, 11, 17.7],
  24: [128, 0, 23.6],
};
export const heatShrink = (m) =>
  m.material === "hse" ||
  (m.material !== "tze" && Number(m.mediaType) === 0x11);
export function tapeGeometry(m) {
  const geometry = (heatShrink(m) ? HSE_TAPES : TAPES)[m.tape];
  if (!geometry)
    throw fieldError("Diese Bandbreite ist für das Material nicht verfügbar.", [
      "tape",
      "material",
    ]);
  return geometry;
}
export const defaults = () => ({
  schema: 1,
  type: "standard",
  tape: 12,
  autoTape: true,
  mediaType: 1,
  material: "auto",
  text: "P700 Server",
  backText: "",
  length: 50,
  autoLength: true,
  diameter: 6,
  sizeMode: "diameter",
  circumference: 20,
  overlap: 5,
  blankOverlap: true,
  repeat: 0,
  repeatGap: 1,
  flagLength: 30,
  sameBack: true,
  backRotation: 180,
  foldMarks: false,
  count: 4,
  fields: "LAN 01\nLAN 02\nLAN 03\nLAN 04",
  widths: "1, 1, 2, 1",
  customWidths: "",
  pitch: 18,
  cellWidth: 16,
  startOffset: 0,
  groupSize: 0,
  groupGap: 0,
  gap: 0,
  rotation: 0,
  align: "center",
  valign: "middle",
  font: "sans",
  fontSize: 3.5,
  autoFont: true,
  autoWrap: true,
  minFont: 1.5,
  bold: true,
  italic: false,
  underline: false,
  lineSpacing: 1.15,
  lineFormats: {},
  letterSpacing: 0,
  padding: 0,
  imageDither: false,
  frame: false,
  dividers: false,
  content: "text",
  code: "https://lazynet.de",
  image: "",
  mirror: false,
  fieldCuts: false,
  copies: 1,
  cut: true,
  sequence: false,
  start: 1,
  step: 1,
  digits: 2,
  prefix: "",
  suffix: "",
  batch: 1,
  csvLabels: null,
});
const positive = (v, name, min = 0.1, max = 1000) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max)
    throw fieldError(
      `${name}: ${min}–${max} mm erlaubt.`,
      parameterFields(name),
    );
  return n;
};
const integer = (v, name, min = 1, max = 100) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw fieldError(
      `${name}: ganze Zahl von ${min} bis ${max}.`,
      parameterFields(name),
    );
  return n;
};
export function sequenceText(m, index) {
  const n = Number(m.start) + index * Number(m.step);
  return `${m.prefix}${String(n).padStart(integer(m.digits, "Ziffern", 1, 8), "0")}${m.suffix}`;
}
// Older drafts attached one symbol to every rendered field. Move that symbol
// into editable text exactly once, including saved queue entries and templates.
export function normalizeDesign(input) {
  const m = { ...defaults(), ...input };
  // A wrap can have a fixed total length. A flag needs a cable dimension.
  if (m.type === "flag" && m.sizeMode === "length") m.sizeMode = "circumference";
  const symbol = String(m.symbol || "");
  if (symbol.length > 32) throw Error("Zusätzlicher Inhalt zu lang.");
  if (symbol) {
    const prefix = (text) =>
      [symbol, String(text || "")].filter(Boolean).join(" ");
    if (m.sequence) m.prefix = `${symbol} ${m.prefix || ""}`;
    else if (["faceplate", "patch", "modules", "terminals"].includes(m.type)) {
      const lines = String(m.fields).split("\n");
      while (lines.length < Math.min(Number(m.count), 100)) lines.push("");
      m.fields = lines.map(prefix).join("\n");
    } else {
      m.text = prefix(m.text);
    }
    if (m.type === "flag" && !m.sameBack) m.backText = prefix(m.backText);
  }
  delete m.symbol;
  delete m.printQuality;
  return m;
}
export function layout(input, batchIndex = 0) {
  const m = normalizeDesign(input);
  validateLineFormats(m.lineFormats);
  if (!FORMATS[m.type] || !TAPES[m.tape])
    throw Error("Unbekanntes Format oder Band.");
  for (const [key, min, max] of [
    ["minFont", 1, 30],
    ["lineSpacing", 1, 3],
    ["letterSpacing", 0, 5],
  ])
    m[key] = positive(m[key], key, min, max);
  if (
    !["text", "qr", "barcode", "image"].includes(m.content) ||
    !["sans", "mono"].includes(m.font)
  )
    throw Error("Unbekannter Inhalt oder Schrift.");
  if (
    !["left", "center", "right"].includes(m.align) ||
    !["top", "middle", "bottom"].includes(m.valign)
  )
    throw Error("Unbekannte Ausrichtung.");
  if (![0, 180].includes(Number(m.backRotation)))
    throw Error("Ungültige Rückseitenrichtung.");
  if (m.sequence) {
    integer(m.start, "Startwert", 0, 99999999);
    integer(m.step, "Schrittweite", 1, 99999999);
  }
  if (String(m.code).length > 2048)
    throw fieldError("Zusätzlicher Inhalt zu lang.", ["code"]);
  const [pins, offset, physical] = tapeGeometry(m),
    height = pins / DOTS,
    cells = [],
    marks = [];
  const pad = positive(m.padding, "Innenabstand", 0, 10),
    font = positive(m.fontSize, "Schriftgröße", 1, 30);
  if (pad * 2 >= height)
    throw fieldError("Der Innenabstand ist für dieses Band zu groß.", [
      "padding",
      "tape",
    ]);
  if (![0, 90, 180, 270, "stack"].includes(m.rotation))
    throw Error("Ungültige Textrichtung.");
  const text = m.sequence ? sequenceText(m, batchIndex) : String(m.text);
  if (text.length > 4096 || String(m.fields).length > 8192)
    throw fieldError(
      "Beschriftung zu lang.",
      text.length > 4096 ? ["text"] : ["fields"],
    );
  if (String(m.backText).length > 4096)
    throw fieldError("Rückseitenbeschriftung zu lang.", ["backText"]);
  const fieldList = String(m.fields).split("\n");
  const field = (i) =>
    m.sequence
      ? sequenceText(m, i + batchIndex * Number(m.count))
      : (fieldList[i] ?? "");
  const add = (x, width, value, rotation = m.rotation) => {
    if (width <= pad * 2)
      throw fieldError(
        "Ein Beschriftungsfeld ist schmaler als seine Innenabstände.",
        ["padding", "length", "count", "repeat", "pitch", "cellWidth", "gap"],
        m.type === "wrap" ? "TEXT_FIT" : "LAYOUT",
      );
    cells.push({ x, width, text: value, rotation });
  };
  const circumference = () =>
    m.sizeMode === "diameter"
      ? Math.PI * positive(m.diameter, "Kabeldurchmesser", 1, 100)
      : positive(m.circumference, "Kabelumfang", 3, 500);
  let length = 0;
  if (m.type === "standard") {
    // Conservative initial width; renderer validates every glyph against this geometry.
    const longest = Math.max(...text.split("\n").map((t) => [...t].length), 1);
    length = m.autoLength
      ? Math.max(
          m.cut ? MIN_AUTO_DOTS / DOTS : 20,
          longest * font * 0.7 +
            2 * pad +
            (m.content !== "text" ? height + 2 : 0),
        )
      : positive(m.length, "Etikettenlänge", 10);
    add(0, length, text);
  } else if (m.type === "wrap") {
    const overlap = positive(m.overlap, "Überlappung", 0, 100);
    length =
      m.sizeMode === "length"
        ? positive(m.length, "Etikettenlänge", 10)
        : circumference() + overlap;
    const printable = length - (m.blankOverlap ? overlap : 0);
    // Only the trailing overlap may grow. Keep the cable circumference and
    // printable area independent of the cutter and do not mutate saved drafts.
    const extended =
      m.cut && m.sizeMode !== "length" && length < MIN_AUTO_DOTS / DOTS;
    if (extended) length = MIN_AUTO_DOTS / DOTS;
    const gap = positive(m.repeatGap, "Wiederholungsabstand", 0, 30);
    const lines = text.split("\n").length;
    const auto = Math.max(
      1,
      Math.floor(
        (printable + gap) /
          (font * lines * Number(m.lineSpacing) + 2 * pad + gap),
      ),
    );
    const count =
      Number(m.repeat) === 0
        ? Math.min(100, auto)
        : integer(m.repeat, "Wiederholungen");
    const width = (printable - (count - 1) * gap) / count;
    for (let i = 0; i < count; i++)
      add(i * (width + gap), width, text, m.rotation === 270 ? 270 : 90);
    if (m.blankOverlap || extended)
      marks.push({
        x: printable,
        width: extended ? length - printable : overlap,
        label: extended
          ? m.blankOverlap
            ? "Überlappung verlängert"
            : "Schnittzugabe"
          : "Überlappung",
      });
  } else if (m.type === "flag") {
    const face = positive(m.flagLength, "Fahnenlänge", 5, 400),
      loop = circumference();
    length = 2 * face + loop;
    add(0, face, text);
    add(
      face + loop,
      face,
      m.sameBack ? text : String(m.backText),
      Number(m.backRotation),
    );
    marks.push({ x: face, width: loop, label: "Kabelbereich" });
  } else {
    const count = integer(m.count, "Felder", 1, 100),
      gap = m.type === "patch" ? 0 : positive(m.gap, "Feldabstand", 0, 50);
    if (m.type === "faceplate") {
      length = positive(m.length, "Gesamtlänge", 10);
      const custom = m.customWidths.trim()
        ? m.customWidths.split(/[,;\s]+/).map((v) => positive(v, "Feldbreite"))
        : null;
      if (
        custom &&
        (custom.length !== count ||
          Math.abs(
            custom.reduce((a, b) => a + b, 0) + gap * (count - 1) - length,
          ) > 0.05)
      )
        throw fieldError(
          "Individuelle Feldbreiten plus Abstände müssen der Gesamtlänge entsprechen.",
          ["customWidths", "gap", "length", "count"],
        );
      let x = 0;
      for (let i = 0; i < count; i++) {
        const w = custom ? custom[i] : (length - gap * (count - 1)) / count;
        add(x, w, field(i));
        x += w + gap;
      }
    } else {
      const pitch = positive(m.pitch, "Rastermaß", 1, 100);
      const groups = integer(m.groupSize, "Gruppengröße", 0, 100),
        groupGap = positive(m.groupGap, "Gruppenabstand", 0, 100);
      let x = positive(m.startOffset, "Startversatz", 0, 100);
      let units;
      if (m.type === "modules") {
        units = String(m.widths)
          .split(/[,;\s]+/)
          .filter(Boolean)
          .map((v) => positive(v, "Module pro Gerät", 0.25, 100));
        if (units.length !== count)
          throw fieldError(
            "Bitte für jedes Gerät seine Breite in Modulen angeben.",
            ["widths", "count"],
          );
      }
      const w =
        m.type === "patch"
          ? positive(m.cellWidth, "Feldbreite", 1, 100)
          : pitch;
      if (m.type === "patch" && w > pitch)
        throw fieldError(
          "Die Feldbreite darf den Portabstand nicht überschreiten.",
          ["cellWidth", "pitch"],
        );
      for (let i = 0; i < count; i++) {
        const span = m.type === "modules" ? units[i] * pitch : pitch;
        add(x, m.type === "patch" ? w : span - gap, field(i));
        x += span;
        if (groups && (i + 1) % groups === 0 && i < count - 1) x += groupGap;
      }
      length = m.type === "patch" ? x - pitch + w : x - gap;
    }
  }
  if (length < 10 || length > 1000 || !Number.isFinite(length))
    throw fieldError(
      "Die berechnete Länge muss zwischen 10 und 1000 mm liegen.",
      [
        "length",
        "diameter",
        "circumference",
        "overlap",
        "flagLength",
        "pitch",
        "count",
      ],
    );
  const multi = ["faceplate", "patch", "modules", "terminals"].includes(m.type);
  cells.forEach((cell, index) => {
    const key = multi
      ? "fields"
      : m.type === "flag" && index === 1 && !m.sameBack
        ? "backText"
        : "text";
    const format = m.lineFormats[key];
    cell.textKey = key;
    cell.textLine = multi ? index : null;
    if (lineFormatActive(format))
      cell.lineFormat = multi
        ? {
            ...format,
            styles: [format.styles[index] || { size: "normal", bold: null }],
          }
        : format;
  });
  if (heatShrink(m) && length > 500)
    throw fieldError("Schrumpfschlauch: maximal 500 mm Länge.", ["length"]);
  return {
    model: m,
    length,
    height,
    physical,
    pins,
    offset,
    widthDots: Math.min(heatShrink(m) ? 3543 : 7086, Math.ceil(length * DOTS)),
    cells,
    marks,
  };
}
export function crc32(data) {
  let c = 0xffffffff;
  for (const b of data) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
export function packRaster(rgba, width, pins, offset) {
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    width > 7086 ||
    pins + offset > 128 ||
    rgba.length !== width * pins * 4
  )
    throw Error("Ungültige Rastergeometrie.");
  const out = new Uint8Array(width * 16);
  for (let x = 0; x < width; x++)
    for (let y = 0; y < pins; y++) {
      const i = (y * width + x) * 4;
      if (
        rgba[i + 3] > 127 &&
        rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114 < 128
      ) {
        const pin = y + offset;
        out[x * 16 + (pin >> 3)] |= 0x80 >> (pin & 7);
      }
    }
  return out;
}
export function parseCsv(text) {
  const rows = [];
  let row = [],
    value = "",
    quoted = false;
  const delimiter = text.split("\n")[0].includes(";") ? ";" : ",";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === delimiter && !quoted) {
      row.push(value);
      value = "";
    } else if (c === "\n" && !quoted) {
      row.push(value.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      value = "";
    } else value += c;
  }
  if (quoted) throw Error("CSV: Anführungszeichen nicht geschlossen.");
  if (value || row.length) {
    row.push(value.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((r) => r.some(Boolean));
}
