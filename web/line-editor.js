import { symbolButton } from "./symbol-picker.js";
import { defaultLineStyle, LINE_SCALES } from "./line-format.js";

// The hidden multiline input remains the serialization/input-event boundary.
// Individual rows edit that same text; there is no second draft or Apply step.
export function createLineEditor(
  input,
  key,
  getModel,
  changeFormat,
  changeWrap,
  resetButton,
) {
  const root = document.createElement("div");
  root.className = "inline-lines";
  root.dataset.lineEditor = key;
  const rows = document.createElement("div");
  rows.className = "inline-line-rows";
  const controls = document.createElement("div");
  controls.className = "line-settings";
  root.append(rows, controls);
  const config = () => getModel().lineFormats[key];
  const lines = () => input.value.split("\n");
  const saveText = (next, focusLine = null, cursor = 0) => {
    const text = next.join("\n");
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (focusLine !== null) {
      drawRows();
      const field = rows.querySelector(`[data-line="${focusLine}"] textarea`);
      field?.focus({ preventScroll: true });
      field?.setSelectionRange(cursor, cursor);
    }
    return true;
  };
  const patchStyle = (index, patch) => {
    const format = config();
    const styles = format.styles.map((s) => ({ ...s }));
    styles[index] = { ...(styles[index] || defaultLineStyle()), ...patch };
    changeFormat({ ...format, styles });
  };
  function drawRows() {
    rows.replaceChildren();
    const values = lines();
    values.forEach((value, index) => {
      const style = config().styles[index] || defaultLineStyle();
      const row = document.createElement("div");
      row.className = "inline-line";
      row.dataset.line = index;
      const heading = document.createElement("div");
      heading.className = "text-field-heading";
      const label = document.createElement("label");
      label.textContent = `Zeile ${index + 1}`;
      const text = document.createElement("textarea");
      text.rows = 1;
      text.id = `${input.id}-line-${index}`;
      text.value = value;
      text.dataset.errorField = `${key}.${index}.text`;
      text.setAttribute("aria-label", `Text Zeile ${index + 1}`);
      label.htmlFor = text.id;
      const actions = document.createElement("div");
      actions.className = "text-field-actions";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "quiet";
      remove.textContent = "−";
      remove.setAttribute("aria-label", `Zeile ${index + 1} entfernen`);
      remove.disabled = values.length === 1;
      remove.onclick = () => {
        const next = lines();
        next.splice(index, 1);
        const styles = config().styles.map((s) => ({ ...s }));
        styles.splice(index, 1);
        saveText(next);
        changeFormat({ ...config(), styles });
        drawRows();
        rows
          .querySelector(
            `[data-line="${Math.min(index, next.length - 1)}"] textarea`,
          )
          ?.focus();
      };
      if (index === 0 && resetButton) actions.append(resetButton());
      actions.append(symbolButton(text), remove);
      heading.append(label, actions);
      let handledText = value;
      text.oninput = () => {
        if (!text.isConnected || text.value === handledText) return;
        handledText = text.value;
        const next = lines();
        const parts = text.value.split("\n");
        next.splice(index, 1, ...parts);
        const caret = text.value.slice(0, text.selectionStart).split("\n");
        if (
          !saveText(
            next,
            parts.length > 1 ? index + caret.length - 1 : null,
            caret.at(-1).length,
          )
        )
          text.value = lines()[index];
      };
      const styleFields = document.createElement("div");
      styleFields.className = "line-style-fields";
      const sizeLabel = document.createElement("label");
      sizeLabel.textContent = "Größe";
      const size = document.createElement("select");
      size.setAttribute("aria-label", `Größe Zeile ${index + 1}`);
      size.dataset.errorField = `${key}.${index}.size`;
      for (const [v, title] of [
        ["small", "Klein"],
        ["normal", "Normal"],
        ["large", "Groß"],
        ["custom", "Eigene Größe …"],
      ])
        size.add(new Option(title, v));
      size.value = style.size;
      sizeLabel.append(size);
      const mmLabel = document.createElement("label");
      mmLabel.textContent = "Größe (mm)";
      mmLabel.hidden = style.size !== "custom";
      const mm = document.createElement("input");
      mm.type = "number";
      mm.min = "1";
      mm.max = "30";
      mm.step = "any";
      mm.setAttribute("aria-label", `Millimeter Zeile ${index + 1}`);
      mm.dataset.errorField = `${key}.${index}.size`;
      mm.value = style.mm === null ? "" : (style.mm ?? config().base);
      mmLabel.append(mm);
      const boldLabel = document.createElement("label");
      boldLabel.className = "check-field";
      const bold = document.createElement("input");
      bold.type = "checkbox";
      bold.checked = style.bold ?? getModel().bold;
      bold.setAttribute("aria-label", `Fett Zeile ${index + 1}`);
      boldLabel.append(bold, "Fett");
      size.onchange = () => {
        const old = config().styles[index] || defaultLineStyle();
        const value =
          old.mm ??
          Math.min(
            30,
            Math.max(1, config().base * (LINE_SCALES[old.size] || 1)),
          );
        patchStyle(index, { size: size.value, mm: value });
        mm.value = value;
        mmLabel.hidden = size.value !== "custom";
      };
      mm.oninput = () =>
        patchStyle(index, { mm: mm.value === "" ? null : Number(mm.value) });
      bold.onchange = () => patchStyle(index, { bold: bold.checked });
      styleFields.append(sizeLabel, mmLabel, boldLabel);
      row.append(heading, text, styleFields);
      rows.append(row);
    });
  }
  const plus = document.createElement("button");
  plus.type = "button";
  plus.className = "add-line";
  plus.textContent = "+ Zeile hinzufügen";
  plus.onclick = () => {
    const values = lines();
    if (key === "fields" && values.length >= 100) return;
    saveText([...values, ""], values.length, 0);
  };
  const fitLabel = document.createElement("label");
  fitLabel.className = "check-field";
  const fit = document.createElement("input");
  fit.type = "checkbox";
  fit.checked = config().fit;
  fit.dataset.errorField = `${key}.fit`;
  fit.onchange = () => changeFormat({ ...config(), fit: fit.checked });
  fitLabel.append(fit, "Gemeinsam passend verkleinern");
  const wrapLabel = document.createElement("label");
  wrapLabel.className = "check-field";
  const wrap = document.createElement("input");
  wrap.type = "checkbox";
  wrap.checked = getModel().autoWrap;
  wrap.dataset.errorField = "autoWrap";
  wrap.onchange = () => changeWrap(wrap.checked);
  wrapLabel.append(wrap, "Automatischer Zeilenumbruch");
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Normalgröße einstellen";
  const baseLabel = document.createElement("label");
  baseLabel.textContent = "Normalgröße (mm)";
  const base = document.createElement("input");
  base.type = "number";
  base.min = "1";
  base.max = "30";
  base.step = "any";
  base.value = Number.isFinite(config().base)
    ? Number(config().base.toFixed(2))
    : "";
  base.dataset.errorField = `${key}.base`;
  base.oninput = () =>
    changeFormat({
      ...config(),
      base: base.value === "" ? null : Number(base.value),
    });
  baseLabel.append(base);
  const hint = document.createElement("p");
  hint.className = "small muted";
  hint.textContent =
    "Klein: 75 % · Normal: 100 % · Groß: 150 %. Größen gelten vor einer gemeinsamen Verkleinerung.";
  details.append(summary, baseLabel, hint);
  controls.append(plus, fitLabel, wrapLabel, details);
  drawRows();
  return root;
}
