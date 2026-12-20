import { layout, DOTS, packRaster } from "./layout.js";
import { MARGIN_DOTS, MIN_AUTO_DOTS } from "./batch.js";
import { detailTextLayer, prepareImage } from "./quality.js";
import { fieldError } from "./validation.js";
import {
  LINE_SCALES,
  defaultLineStyle,
  formatForRotation,
} from "./line-format.js";
// Load optional libraries when their feature is first used.
const libraries = new Map();
export function loadLibrary(name) {
  if (libraries.has(name)) return libraries.get(name);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL(`./vendor/${name}.js`, import.meta.url).href;
    const timer = setTimeout(() => fail(), 15000);
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    const fail = () => {
      clearTimeout(timer);
      libraries.delete(name);
      script.remove();
      reject(
        Error(
          "Code-Bibliothek konnte nicht geladen werden. Bitte erneut versuchen.",
        ),
      );
    };
    script.onerror = fail;
    document.head.append(script);
  });
  libraries.set(name, promise);
  return promise;
}
// Measure actual ink height so capitals, descenders and multiple lines fit the
// printable band. All measurements remain in printer pixels, including preview.
function textBlock(ctx, lines, fs, m) {
  ctx.font = `${m.italic ? "italic " : ""}${m.bold ? "bold " : ""}${fs}px ${m.font === "mono" ? "P700 Mono, monospace" : "P700 Sans, sans-serif"}`;
  const metrics = lines.map((line) => {
    const v = ctx.measureText(line);
    const spacing =
      Math.max(0, [...line].length - 1) * Number(m.letterSpacing) * DOTS;
    const left = Math.max(0, v.actualBoundingBoxLeft || 0);
    return {
      width: Math.max(v.width, v.actualBoundingBoxRight || 0) + left + spacing,
      left,
      ascent: v.actualBoundingBoxAscent || 0,
      descent: v.actualBoundingBoxDescent || 0,
    };
  });
  const ascent = Math.max(...metrics.map((v) => v.ascent), fs * 0.01);
  const descent = Math.max(
    ...metrics.map((v) => v.descent),
    m.underline ? 2 : 0,
  );
  return {
    metrics,
    ascent,
    height: ascent + descent + (lines.length - 1) * fs * Number(m.lineSpacing),
    width: Math.max(...metrics.map((v) => v.width)),
  };
}
function wrapLines(ctx, lines, fs, m, width) {
  const measure = (text) => textBlock(ctx, [text], fs, m).width;
  const wrapped = [];
  for (const paragraph of lines) {
    if (!paragraph.trim()) {
      wrapped.push(paragraph);
      continue;
    }
    let line = "";
    for (const token of paragraph.match(/\S+|\s+/gu) || []) {
      if (!token.trim()) {
        if (line) line += token;
        continue;
      }
      if (measure(line + token) <= width) {
        line += token;
        continue;
      }
      if (line.trim()) {
        wrapped.push(line.trimEnd());
        line = "";
      }
      // Prefer words, but a long identifier must also fit into a fixed field.
      const letters =
        typeof Intl.Segmenter === "function"
          ? Array.from(
              new Intl.Segmenter(undefined, {
                granularity: "grapheme",
              }).segment(token),
              (part) => part.segment,
            )
          : Array.from(token);
      for (const letter of letters) {
        if (line && measure(line + letter) > width) {
          wrapped.push(line);
          line = "";
        }
        line += letter;
      }
    }
    wrapped.push(line.trimEnd());
  }
  return wrapped;
}
function fitStyledText(ctx, sourceLines, m, width, height, wrap, format) {
  const requested = sourceLines.map((_, i) => {
    const style = format.styles[i] || defaultLineStyle();
    return {
      fs:
        (style.size === "custom"
          ? style.mm
          : format.base * LINE_SCALES[style.size]) * DOTS,
      model: { ...m, bold: style.bold ?? m.bold },
    };
  });
  const candidate = (scale) => {
    const lines = [],
      metrics = [];
    let y = 0,
      previousSize = 0;
    sourceLines.forEach((source, i) => {
      const fs = requested[i].fs * scale,
        model = requested[i].model;
      const parts = wrap
        ? wrapLines(ctx, [source], fs, model, width)
        : [source];
      for (const part of parts) {
        const one = textBlock(ctx, [part], fs, model);
        const ascent = part.trim() ? one.ascent : fs * 0.75;
        const inkHeight = part.trim() ? one.height : fs;
        if (metrics.length)
          y += Math.max(previousSize, fs) * (Number(m.lineSpacing) - 1);
        metrics.push({
          ...one.metrics[0],
          fs,
          font: ctx.font,
          bold: model.bold,
          baseline: y + ascent,
          sourceLine: i,
        });
        lines.push(part);
        y += inkHeight;
        previousSize = fs;
      }
    });
    return {
      fs: Math.min(...metrics.map((v) => v.fs)),
      lines,
      block: {
        metrics,
        ascent: metrics[0].baseline,
        height: y,
        width: Math.max(...metrics.map((v) => v.width)),
      },
    };
  };
  const fits = (c) => c.block.width <= width && c.block.height <= height;
  let best = candidate(1);
  if (!format.fit || fits(best)) return best;
  let low = Math.min(
      1,
      (Number(m.minFont) * DOTS) / Math.min(...requested.map((v) => v.fs)),
    ),
    high = 1;
  best = candidate(low);
  if (!fits(best)) return best;
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2,
      current = candidate(middle);
    if (fits(current)) {
      low = middle;
      best = current;
    } else high = middle;
  }
  return best;
}
function fitText(
  ctx,
  sourceLines,
  m,
  width,
  height,
  wrap = false,
  format = null,
) {
  if (format)
    return fitStyledText(ctx, sourceLines, m, width, height, wrap, format);
  const candidate = (fs) => {
    const lines = wrap
      ? wrapLines(ctx, sourceLines, fs, m, width)
      : sourceLines;
    const block = textBlock(ctx, lines, fs, m);
    return { fs, lines, block };
  };
  const fits = (c) => c.block.width <= width && c.block.height <= height;
  if (!m.autoFont) return candidate(Number(m.fontSize) * DOTS);
  let low = Number(m.minFont) * DOTS,
    high = 30 * DOTS;
  let best = candidate(low);
  if (!fits(best)) return best; // The caller reports a useful fit error.
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    const c = candidate(mid);
    if (fits(c)) {
      low = mid;
      best = c;
    } else high = mid;
  }
  // The last binary-search probe may have failed; restore the accepted font
  // before drawing rather than leaving that larger font on the context.
  textBlock(ctx, best.lines, best.fs, m);
  return best;
}
function textLines(text, rotation) {
  return (rotation === "stack" ? [...text].join("\n") : text).split("\n");
}
export async function render(model, index = 0, options = {}) {
  try {
    return await renderLayout(model, index, options);
  } catch (error) {
    if (
      error.code !== "TEXT_FIT" ||
      model.type !== "wrap" ||
      Number(model.repeat || 0) !== 0
    )
      throw error;
    const count = layout(model, index).cells.length;
    if (count <= 1) throw error;
    // Growing text can wrap into extra lines. Keep the selected minimum font
    // size and reduce only automatically chosen repetitions when needed.
    let best = await renderLayout({ ...model, repeat: 1 }, index, options);
    let low = 2,
      high = count - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      try {
        best = await renderLayout({ ...model, repeat: mid }, index, options);
        low = mid + 1;
      } catch (e) {
        if (e.code !== "TEXT_FIT") throw e;
        high = mid - 1;
      }
    }
    best.plan.model.repeat = 0;
    return best;
  }
}
async function renderLayout(model, index = 0, { preview = false } = {}) {
  let p = layout(model, index);
  const m = p.model;
  if (m.content === "qr") await loadLibrary("qrcode");
  else if (m.content === "barcode") await loadLibrary("barcode");
  const name = m.font === "mono" ? "P700 Mono" : "P700 Sans";
  const text =
    p.cells
      .map((cell) => cell.text)
      .filter(Boolean)
      .join(" ") || " ";
  let timer;
  try {
    await Promise.race([
      document.fonts.load(`16px "${name}"`, text),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                "Schrift lädt zu langsam. WLAN prüfen und Vorschau erneut versuchen.",
              ),
            ),
          15000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (m.type === "standard" && m.autoLength && m.content === "text") {
    const scratch = document.createElement("canvas").getContext("2d");
    const label = p.cells[0].text;
    const lines = textLines(label, m.rotation);
    const vertical = Number(m.rotation) % 180 === 90;
    const available = p.pins - 2 * m.padding * DOTS;
    const { block } = fitText(
      scratch,
      lines,
      m,
      vertical ? available : Infinity,
      vertical ? Infinity : available,
      false,
      formatForRotation(p.cells[0].lineFormat, label, m.rotation),
    );
    let length = Math.max(
      m.cut ? MIN_AUTO_DOTS / DOTS : 20,
      Math.ceil(
        (vertical ? block.height : block.width) + 2 * m.padding * DOTS,
      ) / DOTS,
    );
    if (m.cut && Math.round(length * DOTS) >= MIN_AUTO_DOTS) {
      length = Math.max(
        length,
        Math.ceil(
          (vertical ? block.height : block.width) +
            2 * Math.max(m.padding * DOTS, MARGIN_DOTS),
        ) / DOTS,
      );
    }
    p = layout({ ...m, autoLength: false, length }, index);
    p.model.autoLength = true;
  }
  const canvas = document.createElement("canvas");
  canvas.width = p.widthDots;
  canvas.height = p.pins;
  const printContext = canvas.getContext("2d", { willReadFrequently: true });
  const detailText = detailTextLayer(canvas.width, canvas.height);
  // Record drawing commands, but always measure and fit text at printer resolution.
  // Replaying them at a larger scale smooths the display without changing print bits.
  const commands = [];
  let recording = preview;
  const ctx = new Proxy(printContext, {
    get(target, key) {
      const value = target[key];
      if (typeof value !== "function") return value;
      return (...args) => {
        if (
          recording &&
          !["measureText", "getImageData", "putImageData"].includes(key)
        )
          commands.push({ method: key, args });
        if (key === "fillText") return detailText.draw(target, args);
        return value.apply(target, args);
      };
    },
    set(target, key, value) {
      if (recording) commands.push({ property: key, value });
      target[key] = value;
      return true;
    },
  });
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "black";
  ctx.strokeStyle = "black";
  ctx.lineWidth = 1;
  ctx.imageSmoothingEnabled = false;
  let img = null;
  if (m.content === "image") {
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(m.image))
      throw fieldError("Bitte ein PNG-, JPEG- oder WebP-Bild auswählen.", [
        "image",
      ]);
    img = new Image();
    img.src = m.image;
    try {
      await img.decode();
    } catch {
      throw fieldError(
        "Bild konnte nicht gelesen werden. Bitte eine andere Datei wählen.",
        ["image"],
      );
    }
    if (img.naturalWidth * img.naturalHeight > 16000000)
      throw fieldError("Bild auf höchstens 16 Megapixel verkleinern.", [
        "image",
      ]);
  }
  const pad = m.padding * DOTS;
  const trim = m.cut && p.widthDots >= MIN_AUTO_DOTS;
  // A short blank overlap can cover only part of the final cutter margin.
  const rightInset = (cell) => {
    if (!trim) return 0;
    const remaining = p.length - cell.x - cell.width;
    if (remaining < 0.001) return MARGIN_DOTS;
    return m.type === "wrap"
      ? Math.max(0, MARGIN_DOTS - Math.floor(remaining * DOTS))
      : 0;
  };
  const cellPadding = (cell) => [
    trim && cell.x < 0.001 ? Math.max(pad, MARGIN_DOTS) : pad,
    Math.max(pad, rightInset(cell)),
  ];
  // Equal-width fields share the same space budget, including cutter margins.
  // Otherwise an identical first/last label can be smaller than its neighbours.
  // Keep genuinely different widths (e.g. modules) independent.
  const paddingByWidth = new Map();
  for (const cell of p.cells) {
    const key = cell.width.toFixed(6);
    const total = cellPadding(cell).reduce((a, b) => a + b, 0);
    paddingByWidth.set(key, Math.max(paddingByWidth.get(key) || 0, total));
  }
  let smallest = Infinity;
  const textLayouts = [];
  for (const cell of p.cells) {
    const x = cell.x * DOTS,
      w = cell.width * DOTS,
      h = p.pins;
    let [padLeft, padRight] = cellPadding(cell);
    if (p.cells.length > 1) {
      const extra =
        Math.max(
          0,
          paddingByWidth.get(cell.width.toFixed(6)) - padLeft - padRight,
        ) / 2;
      padLeft += extra;
      padRight += extra;
    }
    if (m.frame) {
      // Keep the cutter compensation columns white, including borders.
      const insetLeft = trim && cell.x < 0.001 ? MARGIN_DOTS : 0;
      const insetRight = rightInset(cell);
      ctx.strokeRect(
        Math.round(x) + insetLeft + 0.5,
        0.5,
        Math.floor(w) - insetLeft - insetRight - 1,
        h - 1,
      );
    } else if (m.dividers && cell !== p.cells[0]) {
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x + w / 2 + (padLeft - padRight) / 2, h / 2);
    const rot = cell.rotation === "stack" ? 0 : Number(cell.rotation);
    ctx.rotate((rot * Math.PI) / 180);
    let areaW = rot % 180 ? h - 2 * pad : w - padLeft - padRight,
      areaH = rot % 180 ? w - padLeft - padRight : h - 2 * pad;
    let left = -areaW / 2,
      top = -areaH / 2;
    if (m.content !== "text") {
      const size = Math.min(areaH, areaW * (cell.text?.trim() ? 0.45 : 1));
      if (m.content === "qr") {
        if (!m.code) throw fieldError("Bitte QR-Inhalt eingeben.", ["code"]);
        window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs["UTF-8"];
        const qr = window.qrcode(0, "M");
        qr.addData(m.code);
        try {
          qr.make();
        } catch {
          throw fieldError("QR-Inhalt ist zu lang. Bitte kürzen.", ["code"]);
        }
        const count = qr.getModuleCount(),
          scale = Math.floor(size / (count + 8));
        if (scale < 2)
          throw fieldError(
            "QR-Code zu dicht: breiteres Band, kürzeren Inhalt oder größeres Feld wählen.",
            ["code", "tape", "padding"],
          );
        const used = (count + 8) * scale;
        for (let row = 0; row < count; row++)
          for (let col = 0; col < count; col++)
            if (qr.isDark(row, col))
              ctx.fillRect(
                Math.round(left) + (col + 4) * scale,
                Math.round(top) + (row + 4) * scale,
                scale,
                scale,
              );
        left += used + pad;
        areaW -= used + pad;
      } else if (m.content === "barcode") {
        const bar = document.createElement("canvas");
        const caption = !!cell.text.trim(),
          textHeight = caption
            ? Math.min(
                m.autoFont
                  ? areaH * 0.4
                  : Number(m.fontSize) * DOTS * Number(m.lineSpacing),
                areaH * 0.4,
              )
            : 0;
        const barHeight = Math.floor(areaH - textHeight - (caption ? pad : 0));
        if (barHeight < 12)
          throw fieldError(
            "Barcode benötigt mehr Druckhöhe. Breiteres Band oder weniger Innenabstand wählen.",
            ["tape", "padding"],
          );
        try {
          window.JsBarcode(bar, m.code, {
            format: "CODE128",
            width: 2,
            height: barHeight,
            displayValue: false,
            margin: 0,
            marginLeft: 20,
            marginRight: 20,
            background: "#fff",
            lineColor: "#000",
          });
        } catch {
          throw fieldError("Code 128 benötigt einen gültigen Text.", ["code"]);
        }
        if (bar.width > areaW)
          throw fieldError(
            "Barcode zu breit: längeres Feld oder kürzeren Inhalt wählen.",
            ["code", "length", "tape"],
          );
        ctx.drawImage(
          bar,
          Math.round(left + (areaW - bar.width) / 2),
          Math.round(top),
        );
        top += barHeight + pad;
        areaH = textHeight;
        if (!caption) areaW = 0;
      } else if (img) {
        const scale = Math.min(size / img.width, areaH / img.height),
          iw = img.width * scale,
          ih = img.height * scale;
        const prepared = prepareImage(
          img,
          Math.max(1, Math.round(iw)),
          Math.max(1, Math.round(ih)),
          m.imageDither,
        );
        ctx.drawImage(
          prepared,
          Math.round(left),
          Math.round(top + (areaH - ih) / 2),
          Math.round(iw),
          Math.round(ih),
        );
        left += iw + pad;
        areaW -= iw + pad;
      }
    }
    const text = cell.text;
    const sourceLines = textLines(text, cell.rotation);
    if (text.trim() && areaW > 0) {
      const { fs, lines, block } = fitText(
        ctx,
        sourceLines,
        m,
        areaW,
        areaH,
        !!m.autoWrap &&
          cell.rotation !== "stack" &&
          !(m.type === "standard" && m.autoLength),
        formatForRotation(cell.lineFormat, text, cell.rotation),
      );
      textLayouts.push({
        lines,
        fontSize: fs / DOTS,
        width: block.width / DOTS,
        height: block.height / DOTS,
        availableWidth: areaW / DOTS,
        availableHeight: areaH / DOTS,
        lineFontSizes: block.metrics.map((v) => (v.fs ?? fs) / DOTS),
        lineBold: block.metrics.map((v) => v.bold ?? m.bold),
      });
      const fits = () => block.width <= areaW && block.height <= areaH;
      if (!fits()) {
        const key = cell.textKey;
        const rows = [
          ...new Set(
            block.metrics
              .filter((v) => block.height > areaH || v.width > areaW)
              .map((v) => cell.textLine ?? v.sourceLine)
              .filter((v) => v !== undefined),
          ),
        ];
        const fields = cell.lineFormat
          ? [
              ...(cell.rotation === "stack" ? [key] : []),
              ...rows.flatMap((row) => [
                `${key}.${row}.text`,
                `${key}.${row}.size`,
              ]),
              `${key}.fit`,
              `${key}.base`,
              "minFont",
              "autoWrap",
            ]
          : [key, "fontSize", "minFont", "autoFont", "autoWrap"];
        if (m.type === "wrap" && Number(m.repeat) > 0) fields.push("repeat");
        const dimensions = [];
        for (const [name, needed, available] of [
          ["Textbreite", block.width, areaW],
          ["Texthöhe", block.height, areaH],
        ]) {
          if (needed <= available) continue;
          const mm = (value) =>
            (value / DOTS).toLocaleString("de-DE", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 3,
            });
          dimensions.push(
            `${name}: ${mm(needed)} mm benötigt, ${mm(available)} mm verfügbar.`,
          );
        }
        const suggestions = [];
        if (pad > 0) {
          fields.push("padding");
          suggestions.push("Innenabstand verringern");
        }
        suggestions.push("Text kürzen oder Schrift verkleinern");
        if (!m.autoWrap && block.width > areaW)
          suggestions.push("Zeilenumbruch aktivieren");
        if (m.type === "wrap" && Number(m.repeat) > 1)
          suggestions.push("weniger Wiederholungen wählen");
        throw fieldError(
          `Text passt nicht ins Feld. ${dimensions.join(" ")} ${suggestions.join("; ")}.`,
          fields,
          "TEXT_FIT",
        );
      }
      smallest = Math.min(smallest, fs / DOTS);
      const total = block.height;
      let y =
        top +
        (m.valign === "top"
          ? 0
          : m.valign === "bottom"
            ? areaH - total
            : (areaH - total) / 2) +
        block.ascent;
      ctx.textBaseline = "alphabetic";
      for (const [lineIndex, line] of lines.entries()) {
        const metric = block.metrics[lineIndex];
        if (metric.font) {
          ctx.font = metric.font;
          y =
            top +
            (m.valign === "top"
              ? 0
              : m.valign === "bottom"
                ? areaH - total
                : (areaH - total) / 2) +
            metric.baseline;
        }
        const { width, left: inkLeft } = block.metrics[lineIndex],
          tx =
            left +
            (m.align === "left"
              ? 0
              : m.align === "right"
                ? areaW - width
                : (areaW - width) / 2);
        if (Number(m.letterSpacing)) {
          let cx = tx + inkLeft;
          for (const ch of line) {
            ctx.fillText(ch, cx, y);
            cx += ctx.measureText(ch).width + Number(m.letterSpacing) * DOTS;
          }
        } else ctx.fillText(line, tx + inkLeft, y);
        if (m.underline) ctx.fillRect(tx, y + 1, width, 1);
        y += fs * Number(m.lineSpacing);
      }
    }
    ctx.restore();
  }
  if (m.foldMarks && m.type === "flag")
    for (const mark of p.marks)
      for (const mm of [mark.x, mark.x + mark.width]) {
        ctx.fillRect(Math.round(mm * DOTS), 0, 1, 3);
        ctx.fillRect(Math.round(mm * DOTS), p.pins - 3, 1, 3);
      }
  recording = false;
  detailText.composite(printContext);
  // The exact pixel view and transferred bytes still share this one-bit image.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v =
      pixels.data[i] * 0.299 +
        pixels.data[i + 1] * 0.587 +
        pixels.data[i + 2] * 0.114 <
      128
        ? 0
        : 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  if (m.mirror) {
    const tmp = document.createElement("canvas");
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    tmp.getContext("2d").drawImage(canvas, 0, 0);
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }
  // Internal cut guides are opt-in and only meaningful for separate field labels.
  const cutColumns = [];
  if (
    m.fieldCuts &&
    ["faceplate", "patch", "modules", "terminals"].includes(m.type)
  ) {
    for (let i = 1; i < p.cells.length; i++) {
      const previous = p.cells[i - 1],
        cell = p.cells[i];
      const raw = Math.round(
        ((previous.x + previous.width + cell.x) / 2) * DOTS,
      );
      const x = m.mirror ? canvas.width - 1 - raw : raw;
      cutColumns.push(x);
      for (let y = 0; y < p.pins; y++) if (y % 8 < 4) ctx.fillRect(x, y, 1, 1);
    }
  }
  return {
    canvas,
    previewCanvas: preview
      ? smoothPreview(commands, canvas.width, p.pins, m.mirror, cutColumns)
      : null,
    plan: p,
    fontSize: Number.isFinite(smallest) ? smallest : null,
    textLayouts,
    raster: packRaster(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      canvas.width,
      p.pins,
      p.offset,
    ),
  };
}

function smoothPreview(commands, width, height, mirror, cutColumns) {
  // Bound memory and canvas dimensions even for metre-long labels on a phone.
  const scale = Math.max(
    1,
    Math.min(
      4,
      Math.floor(8192 / width),
      Math.floor(Math.sqrt(2000000 / (width * height))),
    ),
  );
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.save();
  if (mirror) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  for (const command of commands) {
    if (command.method) ctx[command.method](...command.args);
    else ctx[command.property] = command.value;
  }
  ctx.restore();
  ctx.fillStyle = "black";
  for (const x of cutColumns)
    for (let y = 0; y < height; y++) if (y % 8 < 4) ctx.fillRect(x, y, 1, 1);
  return canvas;
}
