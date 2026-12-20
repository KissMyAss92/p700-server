import {
  FORMATS,
  TAPES,
  DOTS,
  tapeGeometry,
  heatShrink,
  defaults,
  crc32,
  parseCsv,
  layout,
  normalizeDesign,
} from "./layout.js";
import { symbolButton } from "./symbol-picker.js";
import { createLineEditor } from "./line-editor.js";
import { fieldError } from "./validation.js";
import {
  LINE_KEYS,
  reconcileLineStyles,
  lineFormatActive,
  defaultLineStyle,
} from "./line-format.js";
import { render, loadLibrary } from "./render.js";
import { buildBatch } from "./batch.js";
import { printerErrors, jobError, queueNotice } from "./printer-errors.js";
const $ = (id) => document.getElementById(id),
  native = !!window.P700Native;
if (native) {
  document.title = "P700 ESP Client";
  document.querySelector(".brand strong").textContent = "ESP Client";
}
let model = defaults(),
  rendered = null,
  status = null,
  connecting = false,
  authenticating = false,
  connectionError = "",
  session = native
    ? sessionStorage.getItem("p700-session") || ""
    : "browser-session",
  busy = false,
  printStage = "",
  pendingPrint = null,
  renderNumber = 0,
  view = "editor",
  csvLabels = null;
try {
  const saved = JSON.parse(localStorage.getItem("p700-draft"));
  if (saved?.schema === 1 && FORMATS[saved.type])
    model = { ...model, ...saved };
} catch {}
function csvFrom(m) {
  const rows = m.csvLabels;
  return Array.isArray(rows) &&
    rows.length > 0 &&
    rows.length <= 100 &&
    rows.every((v) => typeof v === "string" && v.length <= 4096)
    ? [...rows]
    : null;
}
csvLabels = csvFrom(model);
let formatDrafts = {};
try {
  const saved = JSON.parse(localStorage.getItem("p700-format-drafts"));
  if (saved && typeof saved === "object" && !Array.isArray(saved))
    formatDrafts = saved;
} catch {}
let counter = 0;
const pending = new Map();
window.nativeReply = (id, result) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (result.status === 401) {
    session = "";
    sessionStorage.removeItem("p700-session");
    updateConnection();
  }
  result.error && result.ok === false
    ? p.reject(Error(result.error))
    : p.resolve(result);
};
window.nativeConnection = (message) => {
  pendingPrint = null;
  session = "";
  sessionStorage.removeItem("p700-session");
  status = null;
  connectionError = message || "Bluetooth-Verbindung getrennt.";
  updateConnection();
  message && msg(message);
};
function nativeCall(path, body = {}) {
  return new Promise((resolve, reject) => {
    const id = String(++counter);
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error("Bluetooth-Anfrage abgelaufen. Verbindung prüfen."));
    }, 45000);
    pending.set(id, { resolve, reject, timer });
    window.P700Native.request(
      id,
      path,
      JSON.stringify({ token: session, body }),
    );
  });
}
async function api(path, body) {
  let result;
  if (native) result = await nativeCall(path, body || {});
  else {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "X-P700-Session": session,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
    result = await r.json();
  }
  if (result.status === 401) {
    session = "";
    sessionStorage.removeItem("p700-session");
    if (!native) location.reload();
    updateConnection();
  }
  if (result.ok === false)
    throw Object.assign(Error(result.error || "Anfrage fehlgeschlagen"), {
      code: result.error_code,
      discardToken: result.discard_token,
    });
  return result;
}
let messageTimer;
function msg(text) {
  $("message").textContent = text;
  $("message").hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => ($("message").hidden = true), 9000);
}
function run(fn) {
  return async (e) => {
    e?.preventDefault();
    try {
      await fn(e);
    } catch (error) {
      if (error.fields) {
        markFieldErrors(error);
        $("preview-error").textContent = error.message;
        $("preview-error").hidden = false;
      }
      msg(error.message || String(error));
    }
  };
}
function showView(next) {
  view = next;
  history.replaceState(null, "", `#${next === "device" ? "settings" : next}`);
  for (const id of ["editor", "templates", "device", "queue"])
    $(id).hidden = id !== next;
  document
    .querySelectorAll("[data-view]")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === next));
  $("print-bar").hidden = next !== "editor";
  if (next === "templates") showTemplates();
  if (next === "queue") showQueue();
  if (next === "device") loadDevice();
  else clearMcpToken();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document
  .querySelectorAll("[data-view]")
  .forEach((b) => (b.onclick = () => showView(b.dataset.view)));
document.querySelector(".brand").onclick = (e) => {
  e.preventDefault();
  showView("editor");
};
const glyphs = {
  standard: "Abc",
  wrap: "↻",
  faceplate: "▭▭",
  flag: "⚑",
  patch: "▣▣",
  modules: "▥",
  terminals: "123",
};
for (const [type, [title]] of Object.entries(FORMATS)) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "format";
  b.dataset.format = type;
  const g = document.createElement("span");
  g.className = "format-glyph";
  g.textContent = glyphs[type];
  const t = document.createElement("span");
  t.textContent = title;
  b.append(g, t);
  b.onclick = () => selectFormat(type);
  $("formats").append(b);
}
function selectFormat(type) {
  if (model.type === type) return;
  formatDrafts[model.type] = { ...model };
  const saved = formatDrafts[type];
  if (saved?.schema === 1 && saved.type === type) {
    model = { ...defaults(), ...saved };
    csvLabels = csvFrom(model);
    drawFields();
    scheduleRender();
    return;
  }
  if (csvLabels) model.batch = 1;
  csvLabels = null;
  applyFormatDefaults(type);
  drawFields();
  scheduleRender();
}
function applyFormatDefaults(type) {
  model.type = type;
  if (type === "wrap") {
    model.text = "LAN 01";
    model.rotation = 90;
    model.fontSize = 2.5;
  } else if (type === "flag") {
    model.text = "LAN 01";
    model.rotation = 0;
  } else if (type === "patch") {
    model.pitch = 18;
    model.cellWidth = 16;
    model.rotation = 0;
  } else if (type === "modules") {
    model.pitch = 18;
    model.rotation = 0;
  } else if (type === "terminals") {
    model.pitch = 5.2;
    model.fields = "1\n2\n3\n4";
    model.rotation = 90;
    model.fontSize = 2.5;
  } else {
    model.rotation = 0;
  }
}

function resetSettingsButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "reset-settings quiet";
  button.textContent = "Zurücksetzen";
  button.title = "Einstellungen dieses Etiketts auf Standard zurücksetzen";
  button.onclick = () => {
    const { type, text, fields, backText, code, image } = model;
    model = defaults();
    applyFormatDefaults(type);
    Object.assign(model, { text, fields, backText, code, image });
    csvLabels = null;
    drawFields();
    scheduleRender();
    document.querySelector(".reset-settings")?.focus({ preventScroll: true });
  };
  return button;
}

function primaryText(key) {
  return key === "text" || key === "fields";
}

function field(parent, key, label, kind = "number", options = {}) {
  const hasSymbols = [
    "text",
    "fields",
    "backText",
    "prefix",
    "suffix",
  ].includes(key);
  const wrap = document.createElement(hasSymbols ? "div" : "label");
  wrap.className =
    "field" +
    (options.wide ? " wide" : "") +
    (kind === "checkbox" ? " check-field" : "");
  wrap.textContent = label;
  const e = document.createElement(
    kind === "select" ? "select" : kind === "textarea" ? "textarea" : "input",
  );
  e.id = "field-" + key;
  e.dataset.key = key;
  e.dataset.errorField = key;
  if (hasSymbols) {
    const header = document.createElement("div");
    header.className = "text-field-heading";
    const caption = document.createElement("label");
    caption.htmlFor = e.id;
    caption.textContent = label;
    const actions = document.createElement("div");
    actions.className = "text-field-actions";
    if (primaryText(key) && !lineFormatActive(model.lineFormats?.[key]))
      actions.append(resetSettingsButton());
    actions.append(symbolButton(e));
    if (LINE_KEYS.includes(key)) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "edit-lines quiet";
      edit.textContent = "Zeilen gestalten";
      edit.dataset.lineTarget = e.id;
      const active = lineFormatActive(model.lineFormats?.[key]);
      edit.classList.toggle("active", active);
      edit.setAttribute("aria-pressed", String(active));
      edit.onclick = () => {
        const previous = model.lineFormats?.[key];
        if (key === "fields" && !active) {
          const values = String(model.fields).split("\n");
          while (values.length < model.count) values.push("");
          model.fields = values.join("\n");
          model.count = values.length;
        }
        model.lineFormats = {
          ...model.lineFormats,
          [key]: previous
            ? { ...previous, enabled: !active }
            : {
                enabled: true,
                base: Math.min(
                  30,
                  Math.max(1, rendered?.fontSize ?? model.fontSize),
                ),
                fit: true,
                styles: String(model[key]).split("\n").map(defaultLineStyle),
              },
        };
        drawFields();
        scheduleRender();
      };
      actions.append(edit);
    }
    header.append(caption, actions);
    wrap.replaceChildren(header);
  }
  if (kind === "select")
    for (const [value, text] of options.values) {
      const o = new Option(text, String(value));
      e.add(o);
    }
  else if (kind !== "textarea") e.type = kind;
  for (const attr of ["min", "max", "step", "maxLength"])
    if (options[attr] !== undefined) e[attr] = options[attr];
  if (kind === "checkbox") {
    e.checked = !!model[key];
    wrap.prepend(e);
  } else {
    e.value = model[key] ?? "";
    wrap.append(e);
  }
  e.oninput = e.onchange = () => {
    let value =
      kind === "checkbox"
        ? e.checked
        : kind === "number"
          ? Number(e.value)
          : e.value;
    if (["rotation", "backRotation"].includes(key) && e.value !== "stack")
      value = Number(e.value);
    if (key === "tape") value = Number(e.value);
    // Browsers can emit change on blur after the same input event. Do not
    // invalidate the completed preview just as the user clicks Print.
    if (Object.is(model[key], value)) return;
    if (LINE_KEYS.includes(key) && model.lineFormats?.[key]) {
      const format = model.lineFormats[key];
      model.lineFormats = {
        ...model.lineFormats,
        [key]: {
          ...format,
          styles: reconcileLineStyles(model[key], value, format.styles),
        },
      };
    }
    model[key] = value;
    if (key === "autoWrap")
      document
        .querySelectorAll('[data-error-field="autoWrap"]')
        .forEach((control) => (control.checked = value));
    if (key === "fields" && lineFormatActive(model.lineFormats?.fields)) {
      model.count = value.split("\n").length;
      if ($("field-count")) $("field-count").value = model.count;
    }
    if (
      key === "count" &&
      lineFormatActive(model.lineFormats?.fields) &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 100
    ) {
      const values = String(model.fields).split("\n").slice(0, value);
      while (values.length < value) values.push("");
      const text = values.join("\n");
      model.lineFormats.fields = {
        ...model.lineFormats.fields,
        styles: reconcileLineStyles(
          model.fields,
          text,
          model.lineFormats.fields.styles,
        ),
      };
      model.fields = text;
      const input = $("field-fields");
      input.value = text;
      document
        .querySelector('[data-line-editor="fields"]')
        .replaceWith(makeLineEditor(input, "fields"));
    }
    if (key === "text" && csvLabels) csvLabels[0] = model.text;
    if (key === "sequence" && model.sequence && csvLabels) {
      csvLabels = null;
      drawFields();
    }
    if (key === "autoTape") syncTape();
    if (key === "cut") $("cut").checked = model.cut;
    if (["sizeMode", "content", "sameBack"].includes(key)) drawFields();
    syncParameterVisibility();
    scheduleRender();
  };
  parent.append(wrap);
  if (LINE_KEYS.includes(key) && lineFormatActive(model.lineFormats?.[key])) {
    e.hidden = true;
    wrap.querySelector(".insert-symbol")?.remove();
    wrap.querySelector(".text-field-heading label").htmlFor = `${e.id}-line-0`;
    wrap.append(makeLineEditor(e, key));
  }
  return e;
}
function makeLineEditor(input, key) {
  return createLineEditor(
    input,
    key,
    () => model,
    (format) => {
      model.lineFormats = { ...model.lineFormats, [key]: format };
      scheduleRender();
    },
    (value) => {
      model.autoWrap = value;
      document
        .querySelectorAll('[data-error-field="autoWrap"]')
        .forEach((control) => (control.checked = value));
      scheduleRender();
    },
    primaryText(key) ? resetSettingsButton : null,
  );
}
function syncParameterVisibility() {
  const length = $("field-length");
  if (length)
    length.closest("label").hidden =
      model.type === "standard" && !!model.autoLength;
  const fontSize = $("field-fontSize");
  if (fontSize) fontSize.closest("label").hidden = !!model.autoFont;
  const tape = $("field-tape");
  if (tape) tape.disabled = !!model.autoTape && !!detectedTape();
  const minimum = $("field-minFont");
  if (minimum)
    minimum.closest("label").hidden =
      !model.autoFont &&
      !Object.values(model.lineFormats || {}).some(
        (format) => lineFormatActive(format) && format.fit,
      );
}
const sizes = { min: 0, step: 0.1 };
function detectedTape() {
  const p = status?.printer;
  return p?.connected && p?.ready !== false && TAPES[p.width]
    ? Number(p.width)
    : null;
}
function syncTape() {
  const width = detectedTape();
  const mediaType = Number(status?.printer?.media_type || 1);
  if (!busy && width && model.mediaType !== mediaType) {
    model.mediaType = mediaType;
    scheduleRender();
  }
  if (!busy && model.autoTape && width && Number(model.tape) !== width) {
    model.tape = width;
    if ($("field-tape")) $("field-tape").value = String(width);
    scheduleRender();
  }
  syncParameterVisibility();
}
function controlGroup(parent, title) {
  const group = document.createElement("fieldset");
  group.className = "control-group";
  const legend = document.createElement("legend");
  legend.textContent = title;
  const fields = document.createElement("div");
  fields.className = "fields";
  group.append(legend, fields);
  parent.append(group);
  return fields;
}
function drawFields() {
  model = normalizeDesign(model);
  document.querySelectorAll("[data-format]").forEach((b) => {
    b.classList.toggle("active", b.dataset.format === model.type);
    b.setAttribute(
      "aria-pressed",
      b.dataset.format === model.type ? "true" : "false",
    );
  });
  $("format-title").textContent = FORMATS[model.type][0];
  const parameters = $("parameters");
  parameters.replaceChildren();
  parameters.className = "parameter-groups";
  const textFields = $("text-fields");
  textFields.replaceChildren();
  const multi = ["faceplate", "patch", "modules", "terminals"].includes(
    model.type,
  );
  if (multi) {
    field(
      textFields,
      "fields",
      "Beschriftungen · eine Zeile pro Feld",
      "textarea",
      {
        wide: true,
        maxLength: 8192,
      },
    );
  } else
    field(textFields, "text", "Beschriftung", "textarea", {
      wide: true,
      maxLength: 4096,
    });
  if (model.type === "flag") {
    field(textFields, "sameBack", "Rückseite wie Vorderseite", "checkbox", {
      wide: true,
    });
    if (!model.sameBack)
      field(textFields, "backText", "Rückseite", "textarea", { wide: true });
  }
  const band = controlGroup(parameters, "Band");
  band.classList.add("single-column");
  field(band, "autoTape", "Vom Drucker übernehmen", "checkbox");
  field(band, "tape", "Bandbreite", "select", {
    values: Object.entries(TAPES).map(([key, v]) => [key, `${v[2]} mm`]),
  });
  field(band, "material", "Material", "select", {
    values: [
      ["auto", "Automatisch"],
      ["tze", "Etikettenband"],
      ["hse", "Schrumpfschlauch (HSe)"],
    ],
  });
  const materialNote = document.createElement("p");
  materialNote.className = "small muted";
  materialNote.textContent =
    "Meldet sich Schrumpfschlauch als nicht laminiertes Band, hier Schrumpfschlauch wählen.";
  band.append(materialNote);
  const p = controlGroup(parameters, "Abmessungen");
  if (multi)
    field(p, "count", "Anzahl Felder", "number", { min: 1, max: 100, step: 1 });
  if (csvLabels) {
    const note = document.createElement("div");
    note.id = "csv-active";
    note.className = "field wide small muted";
    const text = document.createElement("p");
    text.textContent = `CSV-Serie: ${csvLabels.length} Etiketten. Oben bearbeitest du die erste Beschriftung.`;
    const clear = document.createElement("button");
    clear.type = "button";
    clear.id = "csv-clear";
    clear.textContent = "CSV-Serie beenden";
    clear.onclick = () => {
      csvLabels = null;
      model.batch = 1;
      drawFields();
      scheduleRender();
    };
    note.append(text, clear);
    textFields.append(note);
  }
  if (["standard", "faceplate"].includes(model.type)) {
    if (model.type === "standard")
      field(p, "autoLength", "Länge automatisch", "checkbox");
    field(
      p,
      "length",
      model.type === "faceplate" ? "Gesamtlänge (mm)" : "Länge (mm)",
      "number",
      { min: 10, max: 1000, step: 0.1 },
    );
  }
  if (["wrap", "flag"].includes(model.type)) {
    field(p, "sizeMode", "Kabelmaß", "select", {
      values: [
        ["diameter", "Durchmesser"],
        ["circumference", "Umfang"],
        ...(model.type === "wrap" ? [["length", "Etikettenlänge"]] : []),
      ],
    });
    const key =
      model.sizeMode === "diameter"
        ? "diameter"
        : model.sizeMode === "length"
          ? "length"
          : "circumference";
    field(
      p,
      key,
      key === "diameter"
        ? "Durchmesser (mm)"
        : key === "length"
          ? "Gesamtlänge (mm)"
          : "Umfang / Kabelbereich (mm)",
      "number",
      { min: 1, max: 1000, step: 0.1 },
    );
  }
  if (model.type === "wrap") {
    field(p, "overlap", "Überlappung (mm)", "number", sizes);
    field(p, "repeat", "Wiederholungen · 0 = automatisch", "number", {
      min: 0,
      max: 100,
      step: 1,
    });
    field(
      p,
      "repeatGap",
      "Abstand zwischen Wiederholungen (mm)",
      "number",
      sizes,
    );
    field(p, "blankOverlap", "Überlappung unbedruckt", "checkbox");
  }
  if (model.type === "flag") {
    field(p, "flagLength", "Länge je Fahnenseite (mm)", "number", {
      min: 5,
      max: 400,
      step: 0.1,
    });
    field(p, "backRotation", "Richtung der Rückseite", "select", {
      values: [
        [0, "Gleich ausgerichtet"],
        [180, "Um 180° gedreht"],
      ],
    });
    field(p, "foldMarks", "Faltmarkierungen drucken", "checkbox");
  }
  if (model.type === "faceplate") {
    field(
      p,
      "customWidths",
      "Individuelle Feldbreiten (mm), optional",
      "text",
      { wide: true },
    );
    field(p, "gap", "Abstand zwischen Feldern (mm)", "number", sizes);
  }
  if (["patch", "modules", "terminals"].includes(model.type)) {
    field(
      p,
      "pitch",
      model.type === "patch"
        ? "Portabstand Mitte–Mitte (mm)"
        : "Grundraster (mm)",
      "number",
      { min: 1, max: 100, step: 0.1 },
    );
    if (model.type === "patch")
      field(p, "cellWidth", "Beschriftungsbreite pro Port (mm)", "number", {
        min: 1,
        max: 100,
        step: 0.1,
      });
    if (model.type === "modules")
      field(p, "widths", "Module je Gerät · z. B. 1, 1, 2, 1", "text", {
        wide: true,
      });
    if (model.type !== "patch")
      field(p, "gap", "Abstand zwischen Feldern (mm)", "number", sizes);
    field(p, "startOffset", "Startversatz (mm)", "number", sizes);
    field(p, "groupSize", "Gruppengröße · 0 = keine", "number", {
      min: 0,
      max: 100,
      step: 1,
    });
    field(p, "groupGap", "Zusätzlicher Gruppenabstand (mm)", "number", sizes);
  }
  const s = $("style-fields"),
    a = $("alignment-fields"),
    f = $("finish-fields");
  for (const group of [s, a, f]) group.replaceChildren();
  field(f, "cut", "Automatisch auf Länge schneiden", "checkbox");
  if (multi)
    field(
      f,
      "fieldCuts",
      "Felder einzeln ausschneiden (gestrichelte Linien)",
      "checkbox",
    );
  const font = controlGroup(s, "Schriftbild");
  field(font, "font", "Schrift", "select", {
    wide: true,
    values: [
      ["sans", "Sans"],
      ["mono", "Mono"],
    ],
  });
  const fontOptions = document.createElement("div");
  fontOptions.className = "option-list";
  font.append(fontOptions);
  const fontSize = controlGroup(s, "Größe & Umbruch");
  field(fontSize, "autoFont", "Automatische Schriftgröße", "checkbox");
  if (Object.values(model.lineFormats || {}).some(lineFormatActive)) {
    const note = document.createElement("p");
    note.className = "field wide small muted";
    note.textContent =
      "Für einzeln gestaltete Zeilen gelten Größe und Anpassung aus „Zeilen gestalten“. Diese Schriftgröße gilt für die übrigen Texte.";
    fontSize.append(note);
  }
  field(
    fontSize,
    "autoWrap",
    "Automatischer Zeilenumbruch bei fester Länge",
    "checkbox",
  );
  field(fontSize, "fontSize", "Schriftgröße (mm)", "number", {
    min: 1,
    max: 30,
    step: 0.1,
  });
  field(fontSize, "minFont", "Kleinste Schrift (mm)", "number", {
    min: 1,
    max: 10,
    step: 0.1,
  });
  for (const [key, label] of [
    ["bold", "Fett"],
    ["italic", "Kursiv"],
    ["underline", "Unterstrichen"],
    ["frame", "Rahmen"],
    ["dividers", "Trennlinien"],
    ["mirror", "Spiegeldruck"],
  ])
    field(
      ["frame", "dividers"].includes(key)
        ? f
        : key === "mirror"
          ? a
          : fontOptions,
      key,
      label,
      "checkbox",
    );
  field(a, "rotation", "Textrichtung", "select", {
    values:
      model.type === "wrap"
        ? [
            [90, "Umlauf ↻"],
            [270, "Umlauf ↺"],
          ]
        : [
            [0, "Horizontal"],
            [90, "90°"],
            [180, "180°"],
            [270, "270°"],
            ["stack", "Buchstaben untereinander"],
          ],
  });
  field(a, "align", "Horizontal", "select", {
    values: [
      ["left", "Links"],
      ["center", "Zentriert"],
      ["right", "Rechts"],
    ],
  });
  field(a, "valign", "Vertikal", "select", {
    values: [
      ["top", "Oben"],
      ["middle", "Mitte"],
      ["bottom", "Unten"],
    ],
  });
  field(a, "padding", "Innenabstand (mm)", "number", sizes);
  field(a, "lineSpacing", "Zeilenabstand (Faktor)", "number", {
    min: 1,
    max: 3,
    step: 0.05,
  });
  field(a, "letterSpacing", "Zeichenabstand (mm)", "number", {
    min: 0,
    max: 5,
    step: 0.1,
  });
  a.append($("field-mirror").closest("label"));
  syncParameterVisibility();
  const c = $("content-fields");
  c.replaceChildren();
  field(c, "content", "Zusätzlicher Inhalt", "select", {
    values: [
      ["text", "Nur Text"],
      ["qr", "QR-Code"],
      ["barcode", "Barcode (Code 128)"],
      ["image", "Bild"],
    ],
  });
  if (["qr", "barcode"].includes(model.content))
    field(c, "code", "Code-Inhalt", "text", { wide: true, maxLength: 2048 });
  $("image-field").hidden = model.content !== "image";
  if (model.content === "image")
    field(c, "imageDither", "Graustufen als Punktmuster drucken", "checkbox");
  const n = $("series-fields");
  n.replaceChildren();
  field(n, "sequence", "Nummernserie verwenden", "checkbox");
  for (const [key, label] of [
    ["start", "Startwert"],
    ["step", "Schrittweite"],
    ["digits", "Ziffern mit führenden Nullen"],
    ["batch", "Anzahl Etiketten"],
  ])
    field(n, key, label, "number", {
      min: key === "start" ? 0 : 1,
      max: key === "digits" ? 8 : 100,
      step: 1,
    });
  field(n, "prefix", "Präfix", "text");
  field(n, "suffix", "Suffix", "text");
  $("field-batch").disabled = !!csvLabels;
  $("copies").value = model.copies;
  $("cut").checked = model.cut;
  syncTape();
}
let renderTimer = null,
  previewProgressTimer = null;
let hasPreview = false;
$("label-form").onsubmit = (e) => e.preventDefault();
function clearFieldErrors() {
  document.querySelectorAll("[data-layout-invalid]").forEach((el) => {
    el.removeAttribute("aria-invalid");
    el.removeAttribute("aria-describedby");
    el.removeAttribute("data-layout-invalid");
  });
}
function markFieldErrors(error) {
  clearFieldErrors();
  const keys = error.fields || [];
  document.querySelectorAll("[data-error-field]").forEach((el) => {
    if (el.hidden || el.closest("[hidden]")) return;
    if (
      !keys.some(
        (key) =>
          el.dataset.errorField === key ||
          el.dataset.errorField.startsWith(key + "."),
      )
    )
      return;
    el.setAttribute("aria-invalid", "true");
    el.setAttribute("aria-describedby", "preview-error");
    el.dataset.layoutInvalid = "true";
    for (let parent = el.parentElement; parent; parent = parent.parentElement)
      if (parent.tagName === "DETAILS") parent.open = true;
  });
}
function validateInputs() {
  for (const el of document.querySelectorAll(
    '#label-form input[type="number"][data-error-field]',
  )) {
    if (el.disabled || el.closest("[hidden]")) continue;
    if (el.value === "" || el.validity.badInput)
      throw fieldError("Bitte eine gültige Zahl eingeben.", [
        el.dataset.errorField,
      ]);
  }
}
function scheduleRender() {
  clearFieldErrors();
  model.csvLabels = csvLabels ? [...csvLabels] : null;
  renderNumber++;
  rendered = null;
  $("print").disabled = true;
  $("add-queue").disabled = true;
  $("preview-mode").disabled = true;
  // Invalidate the printable result immediately, but retain the last image
  // and its dimensions until a complete, current replacement is available.
  $("preview-stage").setAttribute("aria-busy", "true");
  $("preview-stage").dataset.state = "pending";
  $("preview").setAttribute(
    "aria-label",
    "Letzte Druckvorschau – wird aktualisiert",
  );
  if (previewProgressTimer === null) {
    $("preview-progress").hidden = true;
    previewProgressTimer = setTimeout(() => {
      $("preview-progress").hidden = false;
    }, 500);
  }
  $("preview-error").hidden = true;
  // Keep the first scheduled deadline while new characters arrive. Each
  // tick reads the latest draft, so continuous typing still gets updates.
  if (renderTimer === null) {
    renderTimer = setTimeout(() => {
      renderTimer = null;
      updatePreview();
    }, 200);
  }
  try {
    localStorage.setItem("p700-draft", JSON.stringify(model));
    formatDrafts[model.type] = { ...model };
    localStorage.setItem("p700-format-drafts", JSON.stringify(formatDrafts));
  } catch {
    msg("Gerätespeicher voll. Entwurf konnte nicht gespeichert werden.");
  }
}
let previewPixels = localStorage.getItem("p700-preview-pixels") === "true";
// Resizing the displayed canvas never changes the printer raster.
function fitEditorPreview() {
  const canvas = $("preview");
  const available = canvas.parentElement.clientWidth - 8;
  if (available <= 0 || !canvas.width || !canvas.height) return;
  const mobile = window.innerWidth <= 760;
  const editing = document.body.classList.contains("editing-label");
  const height = editing
    ? Math.max(
        36,
        Math.min(72, (window.visualViewport?.height || innerHeight) * 0.18),
      )
    : mobile
      ? 96
      : 140;
  const ratio = canvas.width / canvas.height;
  const fittedHeight = Math.min(height, available / ratio);
  canvas.style.width = `${fittedHeight * ratio}px`;
  canvas.style.height = `${fittedHeight}px`;
}
let viewportFrame;
let nativeKeyboardVisible = null;
let fullViewportHeight = window.visualViewport?.height || innerHeight;
let viewportWidth = innerWidth;
window.nativeKeyboardChanged = (visible) => {
  nativeKeyboardVisible = !!visible;
  updatePreviewViewport();
};
function updatePreviewViewport() {
  cancelAnimationFrame(viewportFrame);
  viewportFrame = requestAnimationFrame(() => {
    const viewportHeight = window.visualViewport?.height || innerHeight;
    if (Math.abs(innerWidth - viewportWidth) > 80) {
      fullViewportHeight = viewportHeight;
      viewportWidth = innerWidth;
    }
    fullViewportHeight = Math.max(fullViewportHeight, viewportHeight);
    const keyboardVisible =
      nativeKeyboardVisible ?? fullViewportHeight - viewportHeight > 100;
    const field = document.activeElement;
    const editing =
      keyboardVisible &&
      window.innerWidth <= 760 &&
      field instanceof HTMLTextAreaElement &&
      !!field.closest("#text-fields") &&
      view === "editor";
    document.body.classList.toggle("editing-label", editing);
    $("finish-text").hidden = !editing;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop || 0;
    document.documentElement.style.setProperty("--preview-top", `${top}px`);
    fitEditorPreview();
    if (!editing) return;
    const preview = document
      .querySelector(".preview-card")
      .getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const bottom = top + (viewport?.height || innerHeight) - 12;
    const minimum = Math.max(top, preview.bottom) + 12;
    const group = field.closest(".inline-line, .field");
    const groupTop = group?.getBoundingClientRect().top ?? rect.top;
    const anchor =
      rect.bottom - groupTop <= bottom - minimum ? groupTop : rect.top;
    // Keep the current text field below the compact preview and above the
    // virtual keyboard, including WebViews with adjustResize.
    if (anchor < minimum) window.scrollBy(0, anchor - minimum);
    else if (rect.bottom > bottom)
      window.scrollBy(0, Math.min(rect.bottom - bottom, anchor - minimum));
  });
}
document.addEventListener("focusin", updatePreviewViewport);
document.addEventListener("focusout", updatePreviewViewport);
window.addEventListener("resize", updatePreviewViewport);
window.visualViewport?.addEventListener("resize", updatePreviewViewport);
window.visualViewport?.addEventListener("scroll", updatePreviewViewport);
new ResizeObserver(fitEditorPreview).observe($("preview").parentElement);
$("finish-text").onclick = () => {
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  updatePreviewViewport();
};
function drawEditorPreview(r) {
  const target = $("preview"),
    source = previewPixels ? r.canvas : r.previewCanvas;
  target.width = source.width;
  target.height = source.height;
  target.getContext("2d").drawImage(source, 0, 0);
  fitEditorPreview();
  target.classList.toggle("print-pixels", previewPixels);
  $("preview-mode").textContent = previewPixels
    ? "Geglättete Vorschau anzeigen"
    : "Druckpixel anzeigen";
  $("preview-mode").setAttribute("aria-pressed", String(previewPixels));
}
$("preview-mode").onclick = () => {
  previewPixels = !previewPixels;
  localStorage.setItem("p700-preview-pixels", String(previewPixels));
  if (rendered) drawEditorPreview(rendered);
};
async function updatePreview() {
  const n = renderNumber;
  try {
    validateInputs();
    const r = await render({ ...model }, 0, { preview: true });
    const batch = buildBatch(
      [
        {
          tape: model.tape,
          material: model.material,
          mediaType: model.mediaType,
          dots: r.plan.widthDots,
          raster: r.raster,
        },
      ],
      { automatic: model.cut, guides: model.cutGuides },
    );
    if (n !== renderNumber) return;
    rendered = r;
    rendered.manualCut = batch.mode === "manual";
    drawEditorPreview(r);
    hasPreview = true;
    $("preview-stage").dataset.state = "ready";
    $("preview").setAttribute("aria-label", "Druckvorschau");
    $("preview").hidden = false;
    $("preview-mode").disabled = false;
    $("preview-error").hidden = true;
    $("dimensions").textContent =
      `${r.plan.length.toFixed(1)} × ${r.plan.physical} mm`;
    $("regions").replaceChildren();
    if (rendered.manualCut) {
      const note = document.createElement("span");
      note.textContent = model.cut
        ? "Unter 24,5 mm. An den gestrichelten Linien von Hand schneiden."
        : "Manueller Streifen. An den gestrichelten Linien schneiden.";
      $("regions").append(note);
    }
    for (const mark of r.plan.marks) {
      const el = document.createElement("span");
      el.textContent = `${mark.label}: ${mark.width.toFixed(1)} mm unbedruckt`;
      $("regions").append(el);
    }
    $("print-summary").textContent = FORMATS[model.type][0];
    updateConnection();
  } catch (e) {
    if (n !== renderNumber) return;
    rendered = null;
    markFieldErrors(e);
    $("preview-stage").dataset.state = "invalid";
    $("preview").setAttribute(
      "aria-label",
      "Letzte Druckvorschau – nicht aktuell, Eingabe prüfen",
    );
    $("preview-error").textContent = hasPreview
      ? `Nicht aktuell – Eingabe prüfen. ${e.message}`
      : e.message;
    $("preview-error").hidden = false;
    $("print").disabled = true;
    $("add-queue").disabled = true;
    $("print-hint").textContent = "Format prüfen";
  } finally {
    if (n === renderNumber) {
      clearTimeout(previewProgressTimer);
      previewProgressTimer = null;
      $("preview-stage").setAttribute("aria-busy", "false");
      $("preview-progress").hidden = true;
    }
  }
}
function updateConnection() {
  if (!session || !status) {
    clearMcpToken();
    $("mcp-settings").hidden = true;
  }
  const working = connecting || authenticating;
  $("connection-progress").hidden = !working;
  $("connection-progress-text").textContent = authenticating
    ? "Anmeldung am ESP läuft …"
    : "Bluetooth-Verbindung wird hergestellt …";
  $("login-progress").hidden = !authenticating;
  $("login-submit").disabled = authenticating;
  $("login-submit").textContent = authenticating ? "Prüfe …" : "Anmelden";
  $("login-close").disabled = authenticating;
  $("password").disabled = authenticating;
  $("remember-password").disabled = authenticating;
  $("login-form").setAttribute("aria-busy", String(authenticating));
  $("login-button").disabled = working;
  const printer = status?.printer;
  const errors = printerErrors(printer);
  const usbConnected = !!printer?.connected;
  const ready = usbConnected && printer?.ready !== false;
  const linked = !!status;
  $("connection").classList.toggle("connected", linked);
  $("connection-text").textContent = connecting
    ? "Verbinde …"
    : linked
      ? native
        ? "Bluetooth verbunden"
        : "ESP verbunden"
      : "Nicht verbunden";
  $("server-status").textContent = connecting
    ? "Verbindung zum ESP wird hergestellt …"
    : linked
      ? `${native ? "Bluetooth zum ESP verbunden" : "ESP erreichbar"} · ${session ? "angemeldet" : "noch nicht angemeldet"}.`
      : connectionError ||
        (native
          ? "Noch keine Bluetooth-Verbindung zum ESP."
          : "ESP nicht erreichbar. Netzwerkverbindung prüfen.");
  $("connect-ble").disabled = working || busy;
  $("connect-ble").textContent = connecting
    ? "Verbindung läuft …"
    : linked
      ? "Anderen ESP auswählen"
      : "ESP über Bluetooth auswählen";
  $("usb-connection").classList.toggle("connected", usbConnected);
  $("usb-connection").classList.toggle(
    "warning",
    !!printer?.plite || (usbConnected && (!ready || errors.length > 0)),
  );
  $("usb-connection-text").textContent = !linked
    ? "USB unbekannt"
    : printer?.plite
      ? "USB: Editor Lite"
      : usbConnected
        ? printer.error1 || printer.error2
          ? "Druckerfehler"
          : "USB verbunden"
        : "USB nicht verbunden";
  $("usb-connection").title = !linked
    ? "USB-Status erst nach Verbindung zum ESP verfügbar"
    : printer?.plite
      ? "Editor Lite am P700 ausschalten"
      : usbConnected
        ? ready
          ? errors.join(" ") || "Brother P700 am USB-Anschluss erkannt"
          : "USB verbunden; warte auf Druckerstatus"
        : "Kein Brother P700 am USB-Anschluss erkannt";

  $("device-status").textContent = !linked
    ? "USB-Drucker: Status erst nach Verbindung zum ESP verfügbar. Etiketten kannst du bereits bearbeiten und sammeln."
    : usbConnected && errors.length
      ? `USB-Drucker: ${errors.join(" ")}`
      : printer?.plite
        ? "USB-Drucker: Editor Lite am P700 ausschalten."
        : usbConnected
          ? !ready
            ? "USB-Drucker: P700 verbunden, warte auf aktuelle Statusantwort."
            : `USB-Drucker: P700 verbunden · ${TAPES[printer.width]?.[2] || printer.width} mm Band.`
          : "USB-Drucker: Kein P700 angeschlossen. Etiketten bearbeiten und sammeln ist möglich; zum Drucken den P700 anschließen.";
  const copiesValid =
    Number.isInteger(Number(model.copies)) &&
    model.copies >= 1 &&
    model.copies <= 20;
  const tapeMismatch =
    ready &&
    !!TAPES[printer.width] &&
    Number(model.tape) !== Number(printer.width);
  const queueMismatch =
    ready && queuePlan && Number(queuePlan.width) !== Number(printer.width);
  const maintenance = !!printer?.maintenance;
  $("print").disabled =
    !rendered || !ready || busy || tapeMismatch || maintenance || !copiesValid;
  $("add-queue").disabled = !rendered || busy || !copiesValid;
  $("queue-print").disabled =
    !queue.length ||
    !ready ||
    busy ||
    !!queueFlight ||
    !queuePlan ||
    queueMismatch ||
    maintenance;
  if (queueFlight) {
    const job = printer?.jobs?.find((j) => j.id === queueFlight.id);
    if (
      job &&
      ["error", "cancelled", "done", "sent"].includes(job.state) &&
      JSON.stringify(queueFlight.result) !== JSON.stringify(job)
    )
      setFlight({ ...queueFlight, result: job });
    $("queue-warning").hidden = false;
    $("queue-warning").textContent = queueNotice(queueFlight, printer);
  } else {
    $("queue-warning").hidden = !queueMismatch;
    $("queue-warning").textContent = queueMismatch
      ? `Stapel: ${TAPES[queuePlan.width][2]} mm · eingelegt: ${TAPES[printer.width]?.[2] || printer.width} mm. Passendes Band einlegen.`
      : "";
  }
  $("queue-clear").disabled = busy;
  $("queue-mode").disabled = busy;
  $("queue-guides").disabled = busy || queuePlan?.mode === "automatic";
  $("queue-ack").disabled = busy;
  $("print-hint").textContent = busy
    ? printStage || "Druck wird vorbereitet …"
    : usbConnected && errors.length
      ? errors.join(" ")
      : !linked
        ? "ESP verbinden"
        : !ready
          ? usbConnected
            ? "Warte auf Druckerstatus"
            : "P700 per USB anschließen"
          : maintenance
            ? "Geräteeinstellungen oder Update aktiv"
            : tapeMismatch
              ? `Entwurf: ${TAPES[model.tape][2]} mm · Band im P700: ${TAPES[printer.width][2]} mm`
              : !copiesValid
                ? "1–20 Kopien eingeben"
                : !session
                  ? "Anmeldung beim Drucken"
                  : rendered?.manualCut
                    ? "Von Hand schneiden"
                    : `${TAPES[model.tape][2]} mm · bereit`;
  $("login-button").hidden = !!session;
  $("logout-button").hidden = !session;
  $("print-progress").hidden = !busy;
  $("print-progress-text").textContent =
    printStage || "Druck wird vorbereitet …";
  for (const [id, title] of [
    ["print", "Drucken ↗"],
    ["queue-print", "Stapel drucken"],
  ]) {
    const button = $(id);
    button.setAttribute("aria-busy", String(busy));
    if (button.dataset.busy !== String(busy)) {
      button.dataset.busy = String(busy);
      button.innerHTML = busy
        ? '<span class="spinner" aria-hidden="true"></span> Druck läuft …'
        : title;
    }
  }
}
let refreshing = false;
async function refresh() {
  if (refreshing || connecting || authenticating) return;
  refreshing = true;
  try {
    status = await api("/api/status");
    connectionError = "";
    syncTape();
    updateConnection();
    const p = status.printer;
    $("device-info").replaceChildren();
    for (const [key, value] of [
      ["Firmware", status.version],
      ["Hostname", status.hostname],
      ["WLAN", status.wifi_connected ? status.wifi_ssid : "Nicht verbunden"],
      ["IP", status.ip || "192.168.4.1"],
      ["Setup-WLAN", status.ap ? status.ap_name : "Aus"],
    ]) {
      const dt = document.createElement("dt"),
        dd = document.createElement("dd");
      dt.textContent = key;
      dd.textContent = value || "–";
      $("device-info").append(dt, dd);
    }
    $("wifi-state").textContent =
      status.network_change_error ||
      (status.network_change_phase === "connecting"
        ? "Verbindung wird getestet …"
        : status.network_change_ip
          ? `Verbunden: ${status.network_change_ip}`
          : "");
    $("job-list").replaceChildren();
    for (const j of (p.jobs || []).slice(-5).reverse()) {
      const el = document.createElement("div");
      el.className = "job";
      const states = {
        receiving: "Wird übertragen",
        queued: "Wartet",
        printing: "Druckt",
        done: "Gedruckt",
        sent: "Übertragen · Ausgabe prüfen",
        error: "Fehler",
        cancelled: "Abgebrochen",
      };
      el.textContent = `${states[j.state] || j.state} · ${j.printed}/${j.copies} · ${jobError(j) || j.id.slice(0, 8)}`;
      if (j.state === "queued") {
        const b = document.createElement("button");
        b.textContent = "Abbrechen";
        b.onclick = run(() => api("/api/jobs/cancel", { id: j.id }));
        el.append(b);
      }
      $("job-list").append(el);
    }
    if (session && view === "device") await refreshUpdate();
  } catch (error) {
    status = null;
    if (!connecting && !connectionError)
      connectionError = error.message || "ESP nicht erreichbar.";
    updateConnection();
  } finally {
    refreshing = false;
  }
}
function clearMcpToken() {
  $("mcp-token").value = "";
  $("mcp-token-row").hidden = true;
}
function showMcpSettings(mcp) {
  $("mcp-settings").hidden = !mcp;
  if (!mcp) return;
  $("mcp-state").textContent = mcp.running ? "Druckzugang aktiv." :
    mcp.enabled ? "HTTPS konnte nicht starten. Token erneuern." : "Druckzugang deaktiviert.";
  $("mcp-url").textContent = mcp.enabled ? mcp.url : "";
  $("mcp-enable").textContent = mcp.enabled ? "Token erneuern" : "Zugang aktivieren";
  $("mcp-disable").hidden = !mcp.enabled;
  $("mcp-cert").hidden = !mcp.enabled;
  $("mcp-cert").onclick = () => download("p700-mcp.pem", mcp.certificate, "application/x-pem-file");
}
async function changeMcp(enable) {
  const button = $("mcp-enable"), revoke = $("mcp-disable");
  button.disabled = revoke.disabled = true;
  clearMcpToken();
  try {
    // getRandomValues is available in the HTTP editor. Only the digest leaves the client.
    if (enable) await loadLibrary("sha256");
    const token = enable ? Array.from(crypto.getRandomValues(new Uint8Array(32)),
      byte => byte.toString(16).padStart(2, "0")).join("") : "";
    const mcp = await api("/api/mcp", enable
      ? {action: "enable", digest: window.sha256(token)}
      : {action: "disable"});
    showMcpSettings(mcp);
    if (enable && session && view === "device") {
      $("mcp-token").value = token;
      $("mcp-token-row").hidden = false;
    }
  } finally {
    button.disabled = revoke.disabled = false;
  }
}
$("mcp-enable").onclick = run(() => changeMcp(true));
$("mcp-disable").onclick = run(() => changeMcp(false));
async function loadDevice() {
  await refresh();
  if (!session) return;
  try {
    const s = await api("/api/config");
    showMcpSettings(s.mcp);
    for (const k of ["ssid", "hostname", "repository"])
      if (document.activeElement !== $(k)) $(k).value = s[k] || "";
  } catch (e) {
    msg(e.message);
  }
}
$("login-button").onclick = () => $("login-dialog").showModal();
$("login-close").onclick = () => {
  pendingPrint = null;
  $("login-dialog").close();
};
$("login-dialog").addEventListener("cancel", (event) => {
  if (authenticating) event.preventDefault();
  else pendingPrint = null;
});
function acceptLogin(r) {
  session = r.token;
  sessionStorage.setItem("p700-session", session);
  $("password").value = "";
  $("login-error").textContent = "";
  $("login-dialog").close();
  if (r.credential_warning) msg(r.credential_warning);
}
$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  if (authenticating) return;
  const password = $("password").value;
  authenticating = true;
  $("login-error").textContent = "";
  updateConnection();
  try {
    const body = { password };
    if (native) body.remember_password = $("remember-password").checked;
    acceptLogin(await api("/api/login", body));
  } catch (error) {
    $("login-error").textContent = error.message;
  } finally {
    authenticating = false;
    updateConnection();
  }
  if (session) {
    await loadDevice();
    const target = pendingPrint;
    pendingPrint = null;
    if (target) {
      if (!$(target).disabled) $(target).click();
      else
        msg(
          "Angemeldet. Drucker und Vorschau prüfen, dann Druck erneut starten.",
        );
    }
  }
};
$("remember-password-row").hidden = !native;
$("forget-passwords").hidden = !native;
$("password-storage-note").hidden = !native;
$("forget-passwords").onclick = run(async () => {
  await nativeCall("/native/forget-passwords");
  msg("Gespeicherte Gerätepasswörter auf diesem Smartphone gelöscht.");
});
$("logout-button").onclick = run(async () => {
  await api("/api/logout", {});
  session = "";
  sessionStorage.removeItem("p700-session");
  if (!native) location.reload();
  updateConnection();
});
$("connect-ble").hidden = !native;
$("pairing-help").hidden = !native;
$("local-update").hidden = native;
$("ble-update-note").hidden = !native;
async function connectDevice(automatic = false) {
  if (connecting || authenticating) return;
  pendingPrint = null;
  connecting = true;
  connectionError = "";
  status = null;
  session = "";
  sessionStorage.removeItem("p700-session");
  updateConnection();
  try {
    const connection = await nativeCall(
      automatic ? "/native/connect-last" : "/native/connect",
    );
    if (connection.connected === false) return;
    status = await api("/api/status");
    updateConnection();
    if (!status)
      throw Error("ESP antwortet noch nicht. Bitte erneut verbinden.");
    authenticating = true;
    updateConnection();
    $("login-error").textContent = "";
    try {
      const r = await api("/native/login-saved");
      if (r.token) acceptLogin(r);
    } catch (error) {
      $("login-error").textContent = error.message;
    } finally {
      authenticating = false;
    }
    if (!session) $("login-dialog").showModal();
    else msg("Bluetooth verbunden und am ESP angemeldet.");
  } catch (error) {
    connectionError = error.message;
    throw error;
  } finally {
    connecting = false;
    updateConnection();
  }
  if (session) {
    await loadDevice();
    const target = pendingPrint;
    pendingPrint = null;
    if (target) {
      if (!$(target).disabled) $(target).click();
      else
        msg(
          "Angemeldet. Drucker und Vorschau prüfen, dann Druck erneut starten.",
        );
    }
  }
}
$("connect-ble").onclick = run(() => connectDevice(false));
window.nativeResume = () => {
  if (native && !status && !busy && !connecting && !authenticating)
    connectDevice(true).catch((error) => msg(error.message));
};
$("connection").onclick = () => showView("device");
$("usb-connection").onclick = () => showView("device");
$("copies").oninput = () => {
  model.copies = Number($("copies").value);
  scheduleRender();
  updateConnection();
};
$("cut").onchange = () => {
  model.cut = $("cut").checked;
  $("field-cut").checked = model.cut;
  scheduleRender();
};
$("reset").onclick = () => {
  model = defaults();
  csvLabels = null;
  drawFields();
  scheduleRender();
};
function id() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function printProgress(text) {
  printStage = text;
  updateConnection();
}
async function paintProgress(text) {
  printProgress(text);
  await new Promise((resolve) => setTimeout(resolve, 0));
}
function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
async function preparePrint(meta) {
  try {
    return await api("/api/jobs/prepare", meta);
  } catch (error) {
    if (
      native ||
      !error.discardToken ||
      !["chain_open", "chain_position_unknown"].includes(error.code)
    )
      throw error;
    const dialog = $("chain-dialog");
    $("chain-reason").textContent = error.message;
    $("chain-help").textContent =
      error.code === "chain_open"
        ? "Zum Ausgeben des letzten Etiketts abbrechen und BOOT am ESP kurz drücken."
        : "Prüfe die Ausgabe am Drucker. Nutze bei Bedarf Feed & Cut, um das Band freizugeben.";
    dialog.returnValue = "";
    $("chain-clear").checked = false;
    $("chain-continue").disabled = true;
    const confirmed = await new Promise((resolve) => {
      dialog.onclose = () => resolve(dialog.returnValue === "discard");
      dialog.showModal();
    });
    if (!confirmed) throw Error("Druck abgebrochen. Die Druckkette bleibt erhalten.");
    return api("/api/jobs/prepare", {
      ...meta,
      confirm_band_cleared: true,
      discard_token: error.discardToken,
    });
  }
}
$("chain-clear").onchange = () => {
  $("chain-continue").disabled = !$("chain-clear").checked;
};
async function printOne(r, m, hooks = {}) {
  const job = id(),
    meta = {
      id: job,
      bytes: r.raster.length,
      width: Number(m.tape),
      media_type: Number(status?.printer?.media_type || m.mediaType || 1),
      material: heatShrink(m) ? "hse" : "tze",
      crc32: crc32(r.raster),
      copies: Number(m.copies),
      cut: m.cut,
      ...(r.pages ? { batch_version: 1, pages: r.pages } : {}),
    };
  let prepared = false,
    committed = false;
  try {
    printProgress("Druckauftrag wird am ESP angelegt …");
    hooks.preparing?.(job);
    const first = await preparePrint(meta);
    prepared = first.state === "receiving";
    if (!prepared) throw Error("Unerwarteter Auftragsstatus");
    for (let off = 0; off < r.raster.length; off += 4096) {
      const chunk = r.raster.slice(off, off + 4096);
      if (native)
        await nativeCall("/native/raster", {
          id: job,
          offset: off,
          base64: b64(chunk),
        });
      else {
        const response = await fetch("/api/jobs/data", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-P700-Session": session,
            "X-P700-Job": job,
            "X-P700-Offset": String(off),
          },
          body: chunk,
          signal: AbortSignal.timeout(15000),
        });
        const reply = await response.json();
        if (!response.ok || reply.ok === false)
          throw Error(reply.error || "Übertragung fehlgeschlagen");
      }
      printProgress(
        `Übertragen: ${Math.round((Math.min(off + chunk.length, r.raster.length) / r.raster.length) * 100)} %`,
      );
    }
    // Never automatically resubmit after a lost commit response: inspect the same ID.
    printProgress("Übertragung vollständig · Druck wird gestartet …");
    hooks.committing?.(job);
    committed = true;
    await api("/api/jobs/commit", { id: job });
    const until =
      Date.now() +
      Math.max(150000, (r.pages?.length || Number(m.copies)) * 125000);
    while (Date.now() < until) {
      const s = await api("/api/status");
      status = s;
      updateConnection();
      const j = s.printer.jobs.find((j) => j.id === job);
      printProgress(
        j?.state === "printing"
          ? `Druckt · ${j.printed}/${j.copies} Etiketten`
          : "Auftrag beim ESP · wartet auf Drucker …",
      );
      if (j?.state === "done" || j?.state === "sent") return j.state;
      if (j?.state === "error" || j?.state === "cancelled")
        throw Error(jobError(j) || "Druck abgebrochen");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw Error("Druckstatus unklar. Ausgabe prüfen, bevor du erneut druckst.");
  } catch (e) {
    if (prepared && !committed) {
      try {
        await api("/api/jobs/cancel", { id: job });
      } catch {}
    }
    if (!committed) hooks.failedBeforeCommit?.();
    if (committed)
      throw Error(
        `${e.message} Auftrag ${job.slice(0, 8)}: Status unter Gerät prüfen; kein automatischer Neudruck.`,
      );
    throw e;
  }
}
$("print").onclick = run(async () => {
  if (!session) {
    pendingPrint = "print";
    $("login-dialog").showModal();
    return;
  }
  if (!rendered || busy) return;
  busy = true;
  try {
    await paintProgress("Etiketten und Schnitt werden vorbereitet …");
    const plan = await prepareStack(currentEntries(), model.cut, true);
    requireBatchFirmware();
    const result = await printOne(plan, {
      tape: plan.width,
      material: plan.material,
      copies: 1,
      cut: true,
    });
    msg(
      result === "done"
        ? "Druck vom Gerät bestätigt."
        : "Druck übertragen; Abschluss zeitlich geschätzt. Ausgabe prüfen.",
    );
  } finally {
    busy = false;
    updateConnection();
    void refresh();
    scheduleRender();
  }
});

function templates() {
  try {
    return JSON.parse(localStorage.getItem("p700-templates") || "[]");
  } catch {
    return [];
  }
}
function download(name, text, mime = "application/json") {
  if (native) {
    nativeCall("/native/export", { name, text }).catch((e) => msg(e.message));
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
$("save-template").onclick = () => {
  if (!rendered) return;
  $("template-name").value =
    FORMATS[model.type][0] + " " + model.text.split("\n")[0].slice(0, 30);
  $("name-dialog").showModal();
};
$("name-dialog").onclose = () => {
  if ($("name-dialog").returnValue !== "save") return;
  try {
    const all = templates();
    all.push({
      id: id(),
      name: $("template-name").value,
      model: { ...model },
      preview: rendered.canvas.toDataURL(),
      created: new Date().toISOString(),
    });
    localStorage.setItem("p700-templates", JSON.stringify(all));
    msg("Vorlage auf diesem Gerät gespeichert.");
  } catch {
    msg("Vorlage konnte nicht gespeichert werden. Speicher prüfen.");
  }
};
$("export-label").onclick = () =>
  download("p700-etikett.json", JSON.stringify({ schema: 1, model }, null, 2));
function showTemplates() {
  const list = $("template-list");
  list.replaceChildren();
  const all = templates();
  if (!all.length) {
    const e = document.createElement("p");
    e.className = "empty";
    e.textContent =
      "Noch keine Vorlagen. Speichere dein erstes Etikett im Editor.";
    list.append(e);
  }
  for (const t of all) {
    const c = document.createElement("article");
    c.className = "card";
    const h = document.createElement("h2");
    h.textContent = t.name;
    const p = document.createElement("p");
    p.className = "muted small";
    p.textContent = `${FORMATS[t.model.type]?.[0] || "Etikett"} · ${TAPES[t.model.tape]?.[2]} mm`;
    c.append(h, p);
    if (t.preview?.startsWith("data:image/png;base64,")) {
      const img = document.createElement("img");
      img.src = t.preview;
      img.alt = "Gespeicherte Druckvorschau";
      c.append(img);
    }
    const actions = document.createElement("div");
    actions.className = "actions";
    for (const [label, action] of [
      [
        "Öffnen",
        () => {
          model = { ...defaults(), ...t.model };
          csvLabels = csvFrom(model);
          drawFields();
          scheduleRender();
          showView("editor");
        },
      ],
      [
        "Export",
        () =>
          download(
            "p700-vorlage.json",
            JSON.stringify({ schema: 1, model: t.model, name: t.name }),
          ),
      ],
      [
        "Löschen",
        () => {
          if (confirm(`Vorlage „${t.name}“ löschen?`)) {
            localStorage.setItem(
              "p700-templates",
              JSON.stringify(all.filter((v) => v.id !== t.id)),
            );
            showTemplates();
          }
        },
      ],
    ]) {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = action;
      actions.append(b);
    }
    c.append(actions);
    list.append(c);
  }
}
$("template-import").onchange = run(async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 3e6) throw Error("Vorlage zu groß.");
  const obj = JSON.parse(await f.text());
  if (obj.schema !== 1 || !FORMATS[obj.model?.type])
    throw Error("Ungültige P700-Vorlage.");
  const m = { ...defaults(), ...obj.model };
  await render(m);
  if (m.csvLabels != null && !csvFrom(m))
    throw Error("Ungültige CSV-Serie in der Vorlage.");
  model = m;
  csvLabels = csvFrom(model);
  drawFields();
  scheduleRender();
  showView("editor");
});
$("image-input").onchange = run(async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (
    f.size > 2e6 ||
    !["image/png", "image/jpeg", "image/webp"].includes(f.type)
  )
    throw Error("PNG, JPEG oder WebP bis 2 MB wählen.");
  model.image = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(f);
  });
  scheduleRender();
});
$("csv-input").onchange = run(async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 65536) throw Error("CSV maximal 64 kB.");
  const rows = parseCsv(await f.text());
  if (rows.length > 100 || !rows.length)
    throw Error("1–100 Datenzeilen möglich.");
  const values = rows.map((r) => r[0]);
  model.sequence = false;
  if (["faceplate", "patch", "modules", "terminals"].includes(model.type)) {
    if (values.some((v) => v.includes("\n") || v.includes("\r")))
      throw Error(
        "Dieses Format benötigt eine Zeile je CSV-Feld. Für mehrzeilige Etiketten Standard, Umlauf oder Fahne wählen.",
      );
    model.fields = values.join("\n");
    model.count = values.length;
    csvLabels = null;
  } else {
    csvLabels = values;
    model.text = values[0];
    model.batch = values.length;
  }
  drawFields();
  scheduleRender();
  msg(`${values.length} Beschriftungen übernommen.`);
});
$("scan-wifi").onclick = run(async () => {
  if (!session) {
    $("login-dialog").showModal();
    return;
  }
  $("scan-wifi").disabled = true;
  $("scan-wifi").textContent = "Suche läuft …";
  $("wifi-scan-state").textContent =
    "Der ESP sucht WLAN-Netze. Das kann einige Sekunden dauern …";
  try {
    let s = await api("/api/wifi/scan", { start: true });
    for (let i = 0; s.state === "scanning" && i < 25; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      s = await api("/api/wifi/scan");
    }
    if (s.error) throw Error(s.error);
    if (s.state !== "complete")
      throw Error("WLAN-Suche dauert zu lange. Bitte erneut versuchen.");
    const networks = new Map();
    for (const n of s.networks || []) {
      if (!n.ssid) continue;
      if (!networks.has(n.ssid) || n.rssi > networks.get(n.ssid).rssi)
        networks.set(n.ssid, n);
    }
    $("wifi-networks").replaceChildren(new Option("Manuell eingeben", ""));
    for (const n of [...networks.values()].sort((a, b) => b.rssi - a.rssi))
      $("wifi-networks").add(new Option(`${n.ssid} · ${n.rssi} dBm`, n.ssid));
    $("wifi-scan-state").textContent = networks.size
      ? `${networks.size} WLAN-Netz${networks.size === 1 ? "" : "e"} gefunden. Unter „Gefundene Netze“ auswählen. Gleiche SSIDs werden zusammengefasst.`
      : "Keine sichtbaren WLAN-Netze gefunden. Erneut suchen oder WLAN-Namen manuell eingeben.";
  } catch (error) {
    $("wifi-scan-state").textContent = error.message;
    throw error;
  } finally {
    $("scan-wifi").disabled = false;
    $("scan-wifi").textContent = "Netze suchen";
  }
});
$("wifi-networks").onchange = () =>
  ($("ssid").value = $("wifi-networks").value);
$("save-wifi").onclick = run(async () => {
  await api("/api/config", {
    save: true,
    ssid: $("ssid").value,
    hostname: $("hostname").value,
    wifi_password: $("wifi-password").value,
    open_wifi: $("wifi-open").checked,
  });
  $("wifi-password").value = "";
  msg(
    "WLAN-Verbindung wird getestet. Das Setup-WLAN bleibt vorübergehend erreichbar.",
  );
});
$("save-password").onclick = run(async () => {
  const password = $("new-password").value;
  const length = new TextEncoder().encode(password).length;
  if (password.length < 8)
    throw Error("Bitte mindestens 8 Zeichen als Gerätepasswort eingeben.");
  if (length > 128)
    throw Error("Das Gerätepasswort ist zu lang. Bitte ein kürzeres wählen.");
  if (password !== $("confirm-password").value) {
    $("confirm-password").focus();
    throw Error("Die Passwörter stimmen nicht überein.");
  }
  const button = $("save-password");
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Passwort wird gespeichert …";
  try {
    await api("/api/config", { save: true, password });
  } finally {
    button.disabled = false;
    button.setAttribute("aria-busy", "false");
    button.textContent = "Passwort ändern";
  }
  $("new-password").value = "";
  $("confirm-password").value = "";
  session = "";
  sessionStorage.removeItem("p700-session");
  updateConnection();
  if (!native) location.reload();
  msg("Gerätepasswort gespeichert. Bitte erneut anmelden.");
});
$("save-source").onclick = run(async () => {
  await api("/api/config", {
    save: true,
    repository: $("repository").value,
    release_token: $("release-token").value,
  });
  $("release-token").value = "";
  msg("Updatequelle gespeichert.");
});
async function refreshUpdate() {
  const u = await api("/api/update");
  $("installed").textContent = u.installed_version;
  $("available").textContent = u.available
    ? u.latest_version
    : "Kein neues Release";
  const phase = {
    idle: "Bereit",
    checking: "Suche nach Releases …",
    prepared: "Upload vorbereitet",
    uploading: "Firmware wird hochgeladen …",
    downloading: "Firmware wird geladen …",
    restarting: "Gerät startet neu …",
    error: "Update fehlgeschlagen",
  };
  $("update-state").textContent = u.error || phase[u.phase] || u.phase;
  $("update-progress").hidden = !u.in_progress;
  $("update-progress").value = u.progress || 0;
  $("install-update").disabled = !u.available || u.in_progress;
  $("check-update").disabled = !!u.in_progress;
}
$("check-update").onclick = run(async () => {
  await api("/api/update/check", {});
  await refreshUpdate();
});
$("install-update").onclick = run(async () => {
  if (confirm("Neue Firmware installieren und Gerät neu starten?")) {
    await api("/api/update/install", {});
    await refreshUpdate();
  }
});
$("upload-update").onclick = run(async () => {
  const meta = $("ota-manifest").files[0],
    bin = $("ota-binary").files[0];
  if (!meta || !bin) throw Error("Manifest und App-Firmware auswählen.");
  if (meta.size > 4096 || bin.size > 0x600000) throw Error("Datei zu groß.");
  const m = JSON.parse(await meta.text());
  if (m.size !== bin.size) throw Error("Dateigröße passt nicht zum Manifest.");
  if (!confirm("Firmware prüfen, installieren und Gerät neu starten?")) return;
  await api("/api/update/prepare", m);
  const response = await fetch("/api/update/upload", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-P700-Session": session,
    },
    body: bin,
  });
  const r = await response.json();
  if (!response.ok || r.ok === false) throw Error(r.error);
  msg("Firmware geprüft. Gerät startet neu.");
});
let queue = [],
  queueFlight = null,
  queuePlan = null,
  queueRevision = 0;
try {
  const saved = JSON.parse(localStorage.getItem("p700-queue") || "[]");
  if (Array.isArray(saved)) queue = saved.slice(0, 100);
} catch {}
try {
  queueFlight = JSON.parse(localStorage.getItem("p700-queue-flight") || "null");
} catch {}
$("queue-mode").value =
  localStorage.getItem("p700-queue-mode") === "manual" ? "manual" : "automatic";
$("queue-guides").checked =
  localStorage.getItem("p700-queue-guides") !== "false";
function saveQueue(next) {
  localStorage.setItem("p700-queue", JSON.stringify(next));
  queue = next;
  queuePlan = null;
  queueRevision++;
  $("queue-count").textContent = queue.reduce(
    (sum, e) => sum + Number(e.copies || 1),
    0,
  );
}
function setFlight(value) {
  localStorage.setItem("p700-queue-flight", JSON.stringify(value));
  queueFlight = value;
}
function requireBatchFirmware() {
  if (Number(status?.api_version) < 2 || !status?.api_version)
    throw Error(
      "Für den Druckstapel zuerst die ESP-Firmware auf 0.2.0 oder neuer aktualisieren.",
    );
}
function currentEntries() {
  const snapshot = { ...model },
    labels = csvLabels ? [...csvLabels] : null,
    count = labels ? labels.length : Number(snapshot.batch),
    copies = Number(snapshot.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 20)
    throw fieldError("1–20 Kopien möglich.", ["copies"]);
  if (!Number.isInteger(count) || count < 1 || count * copies > 100)
    throw Error("Maximal 100 Etiketten einschließlich Kopien pro Stapel.");
  return Array.from({ length: count }, (_, index) => ({
    id: id(),
    model: {
      ...snapshot,
      csvLabels: null,
      ...(labels ? { text: labels[index], sequence: false } : {}),
    },
    index,
    copies,
  }));
}
async function prepareStack(entries, automatic, guides, onRendered) {
  const labels = [];
  for (const entry of entries) {
    const copies = Number(entry.copies);
    if (
      !Number.isInteger(copies) ||
      copies < 1 ||
      copies > 20 ||
      labels.length + copies > 100
    )
      throw Error("Maximal 100 Etiketten, je Eintrag 1–20 Kopien.");
    const r = await render(
      { ...entry.model, cut: automatic },
      entry.index || 0,
      { preview: !!onRendered },
    );
    onRendered?.(entry, r);
    for (let i = 0; i < copies; i++)
      labels.push({
        tape: entry.model.tape,
        material: entry.model.material,
        mediaType: entry.model.mediaType,
        dots: r.plan.widthDots,
        raster: r.raster,
      });
  }
  return buildBatch(labels, { automatic, guides });
}
function drawStackPreview(plan) {
  const canvas = $("queue-preview"),
    [pins, offset] = tapeGeometry({
      tape: plan.width,
      material: plan.material,
    }),
    bytes = plan.raster.subarray(0, plan.pages[0].bytes),
    margin = plan.mode === "automatic" ? 14 : 0;
  canvas.width = bytes.length / 16 + margin * 2;
  canvas.height = pins;
  const ctx = canvas.getContext("2d"),
    image = ctx.createImageData(canvas.width, pins);
  image.data.fill(255);
  for (let x = 0; x < bytes.length / 16; x++)
    for (let y = 0; y < pins; y++) {
      const pin = y + offset;
      if (bytes[x * 16 + (pin >> 3)] & (0x80 >> (pin & 7))) {
        const i = (y * canvas.width + x + margin) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = 0;
      }
    }
  ctx.putImageData(image, 0, 0);
  $("queue-preview-card").hidden = false;
  const scale = Math.min(
    1.5,
    Math.max(0.35, (canvas.parentElement.clientWidth - 8) / canvas.width),
  );
  canvas.style.width = canvas.width * scale + "px";
  canvas.style.height = pins * scale + "px";
  $("queue-preview-title").textContent =
    plan.mode === "manual"
      ? `Erster Streifen · ${plan.pages.length} Streifen insgesamt · Druckpixel`
      : `Erstes Etikett · ${plan.labels} Einzelschnitte · Druckpixel`;
  $("queue-preview-card").hidden = false;
}
async function showQueue() {
  const revision = ++queueRevision;
  queuePlan = null;
  $("queue-preview-card").hidden = true;
  const list = $("queue-list");
  list.replaceChildren();
  $("queue-count").textContent = queue.reduce(
    (sum, e) => sum + Number(e.copies || 1),
    0,
  );
  $("queue-warning").hidden = !queueFlight;
  $("queue-warning").textContent = queueNotice(queueFlight, status?.printer);
  $("queue-ack").hidden = !queueFlight;
  if (!queue.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "Noch keine Etiketten. Im Editor mit ＋ hinzufügen.";
    list.append(p);
    $("queue-summary").textContent = "";
    updateConnection();
    return;
  }
  queue.forEach((entry, index) => {
    const card = document.createElement("article");
    card.className = "card queue-item";
    const title = document.createElement("h2");
    title.textContent = `${index + 1}. ${FORMATS[entry.model?.type]?.[0] || "Etikett"}`;
    const text = document.createElement("p");
    text.className = "small muted";
    text.textContent = String(
      entry.model?.text || entry.model?.fields || "",
    ).slice(0, 100);
    card.append(title, text);
    card.dataset.entryId = entry.id;
    const length = document.createElement("p");
    length.className = "queue-length small muted";
    length.textContent = "Vorschau wird berechnet …";
    const thumbnail = document.createElement("canvas");
    thumbnail.className = "queue-thumbnail";
    thumbnail.hidden = true;
    thumbnail.setAttribute("role", "img");
    thumbnail.setAttribute("aria-label", `Vorschau Etikett ${index + 1}`);
    card.append(thumbnail, length);
    const label = document.createElement("label");
    label.textContent = "Kopien";
    const input = document.createElement("input");
    input.type = "number";
    input.min = 1;
    input.max = 20;
    input.value = entry.copies;
    input.disabled = busy;
    input.onchange = run(() => {
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 1 || value > 20) {
        input.value = entry.copies;
        throw fieldError("1–20 Kopien möglich.", ["copies"]);
      }
      const next = queue.map((e) => ({ ...e }));
      next[index].copies = value;
      if (next.reduce((n, e) => n + e.copies, 0) > 100) {
        input.value = entry.copies;
        throw Error("Maximal 100 Etiketten pro Stapel.");
      }
      saveQueue(next);
      showQueue();
    });
    label.append(input);
    card.append(label);
    const actions = document.createElement("div");
    actions.className = "actions";
    for (const [name, fn, disabled] of [
      [
        "↑",
        () => {
          const next = [...queue];
          [next[index - 1], next[index]] = [next[index], next[index - 1]];
          saveQueue(next);
          showQueue();
        },
        index === 0,
      ],
      [
        "↓",
        () => {
          const next = [...queue];
          [next[index + 1], next[index]] = [next[index], next[index + 1]];
          saveQueue(next);
          showQueue();
        },
        index === queue.length - 1,
      ],
      [
        "Im Editor öffnen",
        () => {
          model = {
            ...defaults(),
            ...entry.model,
            copies: entry.copies,
            batch: 1,
          };
          if (model.sequence) {
            const fields = [
              "faceplate",
              "patch",
              "modules",
              "terminals",
            ].includes(model.type)
              ? Number(model.count)
              : 1;
            model.start =
              Number(model.start) +
              (entry.index || 0) * fields * Number(model.step);
          }
          csvLabels = null;
          drawFields();
          scheduleRender();
          showView("editor");
          msg(
            "Als Entwurf geöffnet. Der Eintrag im Stapel bleibt unverändert.",
          );
        },
        false,
      ],
      [
        "Entfernen",
        () => {
          saveQueue(queue.filter((e) => e.id !== entry.id));
          showQueue();
        },
        false,
      ],
    ]) {
      const button = document.createElement("button");
      button.textContent = name;
      button.disabled = busy || disabled;
      button.onclick = run(fn);
      actions.append(button);
    }
    card.append(actions);
    list.append(card);
  });
  $("queue-summary").textContent = "Druckstapel wird geprüft …";
  updateConnection();
  try {
    const plan = await prepareStack(
      queue.map((e) => ({ ...e, model: { ...e.model } })),
      $("queue-mode").value === "automatic",
      $("queue-guides").checked,
      (entry, r) => {
        if (revision !== queueRevision) return;
        const card = [...list.children].find(
          (el) => el.dataset.entryId === entry.id,
        );
        if (!card) return;
        const canvas = card.querySelector("canvas");
        const source = r.previewCanvas || r.canvas;
        const scale = Math.min(1, 600 / source.width, 96 / source.height);
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        canvas
          .getContext("2d")
          .drawImage(source, 0, 0, canvas.width, canvas.height);
        canvas.hidden = false;
        card.querySelector(".queue-length").textContent =
          `Länge ${(r.plan.widthDots / DOTS).toFixed(1)} mm · Band ${r.plan.physical} mm · je Etikett`;
      },
    );
    if (revision !== queueRevision) return;
    queuePlan = plan;
    $("queue-summary").textContent =
      `${plan.labels} Etiketten · ${TAPES[plan.width][2]} mm Band · ${plan.totalMm.toFixed(1)} mm Etikettenlänge. ${plan.reason} ${plan.mode === "manual" ? "Der Drucker trennt nur die fertigen Streifen ab." : ""}`;
    drawStackPreview(plan);
  } catch (e) {
    if (revision !== queueRevision) return;
    $("queue-summary").textContent = e.message;
  }
  updateConnection();
}
$("add-queue").onclick = run(async () => {
  if (busy || !rendered) return;
  const entries = currentEntries(),
    next = [...queue, ...entries];
  if (next.reduce((n, e) => n + e.copies, 0) > 100)
    throw Error("Maximal 100 Etiketten pro Stapel.");
  if (next.some((e) => Number(e.model.tape) !== Number(model.tape)))
    throw Error(
      "Dieser Stapel verwendet eine andere Bandbreite. Erst drucken oder leeren.",
    );
  for (const e of entries) await render(e.model, e.index);
  saveQueue(next);
  msg("Zum Stapel hinzugefügt. Gedruckt wird erst nach „Stapel drucken“.");
  updateConnection();
});
$("queue-mode").onchange = () => {
  localStorage.setItem("p700-queue-mode", $("queue-mode").value);
  showQueue();
};
$("queue-guides").onchange = () => {
  localStorage.setItem("p700-queue-guides", $("queue-guides").checked);
  showQueue();
};
$("queue-clear").onclick = run(() => {
  if (
    confirm(
      "Den gespeicherten Stapel leeren? Bereits gestartete Aufträge laufen weiter.",
    )
  ) {
    saveQueue([]);
    setFlight(null);
    showQueue();
  }
});
$("queue-ack").onclick = run(() => {
  if (
    confirm(
      "Ausgabe und Auftragsstatus geprüft? Ein erneuter Start kann bereits gedruckte Etiketten doppelt ausgeben.",
    )
  ) {
    setFlight(null);
    showQueue();
  }
});
$("queue-print").onclick = run(async () => {
  if (!session) {
    pendingPrint = "queue-print";
    $("login-dialog").showModal();
    return;
  }
  if (busy || queueFlight || !queuePlan) return;
  requireBatchFirmware();
  const entries = queue.map((e) => ({ ...e, model: { ...e.model } })),
    plan = queuePlan;
  busy = true;
  showQueue();
  try {
    await paintProgress("Druckstapel wird vorbereitet …");
    const result = await printOne(
      plan,
      { tape: plan.width, material: plan.material, copies: 1, cut: true },
      {
        preparing: (job) => setFlight({ id: job, state: "preparing" }),
        committing: (job) => setFlight({ id: job, state: "committed" }),
        failedBeforeCommit: () => setFlight(null),
      },
    );
    const ids = new Set(entries.map((e) => e.id));
    saveQueue(queue.filter((e) => !ids.has(e.id)));
    setFlight(null);
    msg(
      result === "done"
        ? "Stapel vom Drucker bestätigt."
        : "Stapel übertragen; Abschluss zeitlich geschätzt. Ausgabe prüfen.",
    );
  } finally {
    busy = false;
    updateConnection();
    void refresh();
    showQueue();
  }
});
$("queue-count").textContent = queue.reduce(
  (sum, e) => sum + Number(e.copies || 1),
  0,
);
let openSections = {};
try {
  openSections = JSON.parse(localStorage.getItem("p700-open-sections")) || {};
} catch {}
for (const section of document.querySelectorAll("[data-layout-section]")) {
  const key = section.dataset.layoutSection;
  section.open = !!openSections[key];
  section.addEventListener("toggle", () => {
    openSections[key] = section.open;
    try {
      localStorage.setItem("p700-open-sections", JSON.stringify(openSections));
    } catch {}
  });
}
drawFields();
scheduleRender();
$("http-notice").hidden = native;
function viewFromHash() {
  const hash = location.hash.slice(1);
  showView(
    hash === "settings" || hash === "device"
      ? "device"
      : ["templates", "queue"].includes(hash)
        ? hash
        : "editor",
  );
}
window.addEventListener("hashchange", viewFromHash);
$("settings-link").onclick = (event) => {
  event.preventDefault();
  showView("device");
};
viewFromHash();
if (native) window.nativeResume();
else refresh();
setInterval(() => {
  if (!busy) refresh();
}, 4000);

window.addEventListener("pageshow", (event) => {
  if (!native && event.persisted) location.reload();
});
