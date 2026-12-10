// One complete, immutable print stack. No printer side effects while planning.
import {
  DOTS,
  TAPES,
  MARGIN_DOTS,
  MIN_AUTO_DOTS,
  tapeGeometry,
  heatShrink,
} from "./layout.js";
import { fieldError } from "./validation.js";
export { MARGIN_DOTS, MIN_AUTO_DOTS } from "./layout.js";
export const MAX_PAGE_DOTS = 7086,
  MAX_BATCH_BYTES = 2 * 1024 * 1024,
  MAX_LABELS = 100;
export function cuttingDecision(labels, automatic = true) {
  if (!labels.length) throw Error("Die Warteschlange ist leer.");
  const width = Number(labels[0].tape);
  if (!TAPES[width] || labels.some((l) => Number(l.tape) !== width))
    throw Error(
      "Für einen Stapel müssen alle Etiketten dieselbe Bandbreite haben.",
    );
  if (labels.length > MAX_LABELS)
    throw Error("Höchstens 100 Etiketten einschließlich Kopien pro Stapel.");
  const material = heatShrink(labels[0]) ? "hse" : "tze";
  if (labels.some((l) => (heatShrink(l) ? "hse" : "tze") !== material))
    throw Error(
      "Für einen Stapel müssen alle Etiketten dasselbe Material haben.",
    );
  const short = labels.some((l) => l.dots < MIN_AUTO_DOTS);
  const mode = automatic && !short ? "automatic" : "manual";
  return {
    mode,
    width,
    material,
    maxPageDots: material === "hse" ? 3543 : MAX_PAGE_DOTS,
    reason:
      short && automatic
        ? "Feste Länge unter 24,5 mm: Dieser gesamte Stapel bleibt maßhaltig und wird als Streifen mit manuellen Schnitten gedruckt. Für Einzelschnitte automatische Länge oder mindestens 24,5 mm wählen."
        : mode === "manual"
          ? "Zusammenhängender Streifen; an den gestrichelten Linien trennen."
          : "Einzelschnitt auf Etikettenlänge; 2 mm freier Rand am Anfang und Ende nötig.",
  };
}
export function dashedColumn(raster, column, pins, offset) {
  for (let y = 0; y < pins; y++)
    if (y % 8 < 4) {
      const pin = y + offset;
      raster[column * 16 + (pin >> 3)] |= 0x80 >> (pin & 7);
    }
}
export function buildBatch(labels, { automatic = true, guides = true } = {}) {
  const decision = cuttingDecision(labels, automatic),
    pages = [];
  for (const l of labels)
    if (
      !(l.raster instanceof Uint8Array) ||
      !Number.isInteger(l.dots) ||
      l.raster.length !== l.dots * 16 ||
      l.dots < 1 ||
      l.dots > decision.maxPageDots
    )
      throw Error("Ungültiges Druckbild im Stapel.");
  if (decision.mode === "automatic") {
    for (const l of labels) {
      const edge = MARGIN_DOTS * 16;
      if (
        l.raster.slice(0, edge).some(Boolean) ||
        l.raster.slice(-edge).some(Boolean)
      )
        throw fieldError(
          "Automatischer Zuschnitt benötigt 2 mm unbedruckten Rand an beiden Enden. Innenabstand erhöhen oder manuellen Streifen wählen.",
          ["padding", "cut"],
        );
      // Firmware adds 14 dots at each end. Removing the same white columns keeps
      // the physical target length, without scaling or clipping any printed ink.
      pages.push({ raster: l.raster.slice(edge, -edge), labels: 1 });
    }
  } else {
    let current = [],
      dots = 0;
    function flush() {
      if (!current.length) return;
      const raster = new Uint8Array((dots + (guides ? 1 : 0)) * 16),
        [pins, offset] = tapeGeometry({
          tape: decision.width,
          material: decision.material,
        });
      let x = 0;
      for (const l of current) {
        raster.set(l.raster, x * 16);
        if (guides) dashedColumn(raster, x, pins, offset);
        x += l.dots;
      }
      if (guides) dashedColumn(raster, dots, pins, offset);
      pages.push({ raster, labels: current.length });
      current = [];
      dots = 0;
    }
    for (const l of labels) {
      if (l.dots > decision.maxPageDots - 2 * MARGIN_DOTS - (guides ? 1 : 0))
        throw Error(
          `Ein Etikett ist für den manuellen Streifen zu lang (maximal ca. ${decision.material === "hse" ? 496 : 996} mm).`,
        );
      if (
        dots + l.dots >
        decision.maxPageDots - 2 * MARGIN_DOTS - (guides ? 1 : 0)
      )
        flush();
      current.push(l);
      dots += l.dots;
    }
    flush();
  }
  const bytes = pages.reduce((n, p) => n + p.raster.length, 0);
  if (bytes > MAX_BATCH_BYTES)
    throw Error("Stapel größer als 2 MB. Bitte in kleinere Stapel aufteilen.");
  const raster = new Uint8Array(bytes);
  let position = 0;
  for (const p of pages) {
    raster.set(p.raster, position);
    position += p.raster.length;
  }
  return {
    ...decision,
    reason:
      decision.mode === "manual" && !guides
        ? "Manueller Streifen in unveränderter Etikettengröße. Schnittlinien sind ausgeschaltet."
        : decision.reason,
    raster,
    pages: pages.map((p) => ({ bytes: p.raster.length, labels: p.labels })),
    labels: labels.length,
    totalMm: labels.reduce((n, l) => n + l.dots / DOTS, 0),
  };
}
