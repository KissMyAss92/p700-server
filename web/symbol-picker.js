import { SYMBOL_GROUPS } from "./symbols.js";

let dialog, search, category, results, message, target, start, end;
function createPicker() {
  dialog = document.createElement("dialog");
  dialog.id = "symbol-dialog";
  dialog.setAttribute("aria-labelledby", "symbol-title");
  dialog.innerHTML = `
    <div class="symbol-heading"><h2 id="symbol-title">Symbol einfügen</h2>
      <button type="button" id="symbol-close" aria-label="Symbolauswahl schließen">✕</button></div>
    <div class="symbol-filters">
      <label>Suchen<input id="symbol-search" type="search" placeholder="Zum Beispiel Pfeil, Strom, Telefon" autocomplete="off"></label>
      <label>Kategorie<select id="symbol-category"><option value="">Alle Kategorien</option></select></label>
    </div>
    <p id="symbol-message" class="small muted" role="status"></p>
    <div id="symbol-results"></div>`;
  document.body.append(dialog);
  search = dialog.querySelector("#symbol-search");
  category = dialog.querySelector("#symbol-category");
  results = dialog.querySelector("#symbol-results");
  message = dialog.querySelector("#symbol-message");
  for (const group of SYMBOL_GROUPS)
    category.add(new Option(group.name, group.name));
  search.oninput = category.onchange = drawSymbols;
  dialog.querySelector("#symbol-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () =>
    target?.focus({ preventScroll: true }),
  );
}

function drawSymbols() {
  results.replaceChildren();
  const query = search.value.trim().toLocaleLowerCase("de");
  let count = 0;
  for (const group of SYMBOL_GROUPS) {
    if (category.value && group.name !== category.value) continue;
    const items = group.symbols.filter(([glyph, name]) =>
      `${glyph} ${name} ${group.name}`.toLocaleLowerCase("de").includes(query),
    );
    if (!items.length) continue;
    const section = document.createElement("section");
    const title = document.createElement("h3");
    title.textContent = group.name;
    const grid = document.createElement("div");
    grid.className = "symbol-grid";
    for (const [glyph, name] of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = glyph;
      button.title = name;
      button.setAttribute("aria-label", name);
      button.dataset.symbol = glyph;
      button.onclick = () => {
        if (!target?.isConnected) return dialog.close();
        if (
          target.maxLength >= 0 &&
          target.value.length - (end - start) + glyph.length > target.maxLength
        ) {
          message.textContent =
            "Das Textfeld ist voll. Bitte zuerst Text kürzen.";
          return;
        }
        target.setRangeText(glyph, start, end, "end");
        target.dispatchEvent(new Event("input", { bubbles: true }));
        dialog.close();
      };
      grid.append(button);
      count++;
    }
    section.append(title, grid);
    results.append(section);
  }
  message.textContent = count
    ? `${count} Symbole · Auswahl fügt an der Cursorposition ein.`
    : "Keine passenden Symbole gefunden.";
  results.scrollTop = 0;
}

export function symbolButton(input) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "insert-symbol quiet";
  button.textContent = "Symbol einfügen";
  button.setAttribute("aria-haspopup", "dialog");
  button.dataset.symbolTarget = input.id;
  button.onpointerdown = (event) => event.preventDefault();
  button.onclick = () => {
    if (!dialog) createPicker();
    target = input;
    start = input.selectionStart ?? input.value.length;
    end = input.selectionEnd ?? start;
    search.value = "";
    category.value = "";
    drawSymbols();
    dialog.showModal();
    dialog.querySelector("#symbol-close").focus();
  };
  return button;
}
