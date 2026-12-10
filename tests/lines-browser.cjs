const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const server = spawn("python3", ["tools/preview.py", "--port", "8073"], {
  stdio: "ignore",
});
let browser;
(async () => {
  await new Promise((r) => setTimeout(r, 400));
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        version: "demo",
        printer: { connected: false, jobs: [] },
        wifi_connected: false,
        ap: true,
        hostname: "Demo",
      },
    }),
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem("p700-draft"))
      localStorage.setItem(
        "p700-draft",
        JSON.stringify({
          schema: 1,
          type: "standard",
          text: "Notstrom\nLicht",
          autoFont: false,
          fontSize: 3.5,
          tape: 24,
          autoTape: false,
          length: 60,
          autoLength: false,
        }),
      );
  });
  await page.goto("http://127.0.0.1:8073");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  const result = await page.evaluate(async () => {
    const { render } = await import("/render.js");
    const { defaults } = await import("/layout.js");
    const { buildBatch } = await import("/batch.js");
    const format = {
      base: 3.5,
      fit: true,
      styles: [
        { size: "custom", mm: 8, bold: true },
        { size: "custom", mm: 4, bold: false },
      ],
    };
    const m = {
      ...defaults(),
      tape: 12,
      autoLength: false,
      length: 55,
      text: "Notstrom\nLicht",
      lineFormats: { text: format },
    };
    const r = await render(m, 0, { preview: true });
    const exact = await render(m);
    if (!r.raster.every((v, i) => v === exact.raster[i]))
      throw Error("Styled preview differs from print");
    buildBatch([{ tape: 12, dots: r.plan.widthDots, raster: r.raster }]);
    let rejected = false;
    try {
      await render({ ...m, lineFormats: { text: { ...format, fit: false } } });
    } catch {
      rejected = true;
    }
    if (!rejected) throw Error("Oversize fixed lines must be rejected");
    const auto = await render({ ...m, tape: 24, autoLength: true });
    const wrap = await render({
      ...m,
      type: "wrap",
      tape: 24,
      diameter: 18,
      repeat: 3,
    });
    const sizes = wrap.textLayouts.map((t) => JSON.stringify(t.lineFontSizes));
    if (new Set(sizes).size !== 1) throw Error("Wrap copies differ");
    const wrapped = await render({
      ...m,
      tape: 24,
      length: 25,
      text: "AA BB CC DD EE\nklein",
      lineFormats: {
        text: {
          base: 3.5,
          fit: false,
          styles: [
            { size: "custom", mm: 5, bold: true },
            { size: "custom", mm: 2, bold: false },
          ],
        },
      },
    });
    const w = wrapped.textLayouts[0];
    if (
      w.lines.length < 3 ||
      w.lineFontSizes.slice(0, -1).some((s) => s !== 5) ||
      w.lineFontSizes.at(-1) !== 2
    )
      throw Error("Automatic wrap loses original line style");
    const flag = await render({
      ...m,
      type: "flag",
      tape: 24,
      sameBack: false,
      backText: "Back",
      lineFormats: {
        text: format,
        backText: {
          base: 2,
          fit: false,
          styles: [{ size: "normal", bold: false }],
        },
      },
    });
    if (flag.textLayouts[1].lineFontSizes[0] !== 2)
      throw Error("Flag back uses front size");
    const mirror = await render({ ...m, mirror: true });
    for (let x = 0; x < r.canvas.width; x++)
      for (let b = 0; b < 16; b++)
        if (
          r.raster[x * 16 + b] !==
          mirror.raster[(r.canvas.width - x - 1) * 16 + b]
        )
          throw Error("Styled mirror broken");
    for (const [bad, field] of [
      [
        {
          ...m,
          content: "image",
          image: "data:image/png;base64,bm90LWFuLWltYWdl",
        },
        "image",
      ],
      [{ ...m, content: "qr", code: "界".repeat(2048) }, "code"],
      [
        { ...m, type: "flag", sameBack: false, backText: "x".repeat(4097) },
        "backText",
      ],
    ]) {
      let marked = false;
      try {
        await render(bad);
      } catch (error) {
        marked = error.fields?.includes(field);
      }
      if (!marked) throw Error(`Missing field error for ${field}`);
    }
    const inactive = await render({
      ...m,
      lineFormats: { text: { ...format, enabled: false } },
    });
    const plain = await render({ ...m, lineFormats: {} });
    if (!inactive.raster.every((v, i) => v === plain.raster[i]))
      throw Error("Inactive styles change ordinary text");
    const growing = {
      ...defaults(),
      type: "wrap",
      tape: 24,
      diameter: 9,
      text: "Notstrom\nLicht",
    };
    const short = await render(growing);
    const longer = await render({
      ...growing,
      text: "Notstrom Verteilerraum Sicherung\nLicht",
    });
    if (longer.textLayouts[0].fontSize >= short.textLayouts[0].fontSize)
      throw Error("Growing wrap text does not shrink");
    if (longer.textLayouts[0].lines.length <= 2)
      throw Error("Growing wrap text does not wrap");
    const dense = {
      ...growing,
      minFont: 2.5,
      text: "Notstrom Verteilerraum Sicherung\nLicht",
    };
    const reduced = await render(dense);
    if (
      reduced.plan.cells.length >= short.plan.cells.length ||
      reduced.plan.model.repeat !== 0
    )
      throw Error("Automatic repetitions must adapt to wrapped lines");
    let explicit = false;
    try {
      await render({ ...dense, repeat: short.plan.cells.length });
    } catch (e) {
      explicit = e.code === "TEXT_FIT" && e.fields.includes("repeat");
    }
    if (!explicit)
      throw Error(
        "Explicit repetitions must remain fixed and flag their control",
      );
    return {
      sizes: r.textLayouts[0].lineFontSizes,
      bold: r.textLayouts[0].lineBold,
      autoLength: auto.plan.length,
    };
  });
  assert.ok(result.sizes[0] < 8);
  assert.ok(Math.abs(result.sizes[0] / result.sizes[1] - 2) < 0.0001);
  assert.deepEqual(result.bold, [true, false]);
  const toggle = page.locator('[data-line-target="field-text"]');
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  assert.ok(await page.isVisible("#field-text"));
  await toggle.click();
  assert.ok(await page.isHidden("#field-text"));
  assert.equal(await page.locator(".inline-line").count(), 2);
  await page.selectOption('[data-line="0"] select', "large");
  await page.selectOption('[data-line="1"] select', "small");
  await page.uncheck('[aria-label="Fett Zeile 2"]');
  await page.fill('[aria-label="Text Zeile 1"]', "Notstrom Verteiler");
  await page.click(".add-line");
  await page.fill('[aria-label="Text Zeile 3"]', "Reserve");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.equal(
    await page.inputValue("#field-text"),
    "Notstrom Verteiler\nLicht\nReserve",
  );
  await page
    .getByRole("button", { name: "Zeile 3 entfernen", exact: true })
    .click();
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.ok(
    await page
      .locator(".inline-lines")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page
    .locator("#print-bar")
    .evaluate((el) => (el.style.visibility = "hidden"));
  await page
    .locator(".inline-lines")
    .screenshot({ path: "docs/images/line-editor-mobile.png" });
  await page.locator("#print-bar").evaluate((el) => (el.style.visibility = ""));
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.click();
  assert.ok(await page.isVisible("#field-text"));
  assert.equal(await page.locator(".inline-line").count(), 0);
  await page.fill("#field-text", "Notstrom\nNeu\nLicht");
  await toggle.click();
  const styles = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("p700-draft")).lineFormats.text.styles.map(
      (s) => s.size,
    ),
  );
  assert.deepEqual(styles, ["large", "large", "small"]);
  await page.reload();
  await page.waitForSelector(".inline-line");
  assert.equal(await page.inputValue('[data-line="2"] select'), "small");
  await page.selectOption('[data-line="0"] select', "custom");
  await page.fill('[aria-label="Millimeter Zeile 1"]', "100");
  await page.waitForSelector(
    '[aria-label="Millimeter Zeile 1"][aria-invalid="true"]',
  );
  assert.ok(await page.isDisabled("#add-queue"));
  await toggle.click(); // Invalid inactive styles must not block the old behavior.
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  await toggle.click();
  await page.fill('[aria-label="Millimeter Zeile 1"]', "");
  await page.waitForSelector(
    '[aria-label="Millimeter Zeile 1"][aria-invalid="true"]',
  );
  await page.reload();
  await page.waitForSelector(".inline-line");
  await page.fill('[aria-label="Millimeter Zeile 1"]', "3");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.equal(await page.locator("[data-layout-invalid]").count(), 0);
  await page.fill('[aria-label="Text Zeile 1"]', "Notstrom\nZusatz");
  assert.equal(await page.locator(".inline-line").count(), 4);
  await toggle.click();
  await page
    .locator("#field-padding")
    .evaluate((el) => (el.closest("details").open = true));
  await page.fill("#field-padding", "10");
  await page.waitForSelector('#field-padding[aria-invalid="true"]');
  await page.fill("#field-padding", "2");
  await page.fill("#field-text", "Notstrom\nLicht");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  await page.click('[data-format="faceplate"]');
  await page.click('[data-line-target="field-fields"]');
  assert.equal(
    await page.locator('[data-line-editor="fields"] .inline-line').count(),
    4,
  );
  await page.click(".add-line");
  assert.equal(await page.inputValue("#field-count"), "5");
  await page.fill("#field-count", "2");
  assert.equal(
    await page.locator('[data-line-editor="fields"] .inline-line').count(),
    2,
  );
  assert.ok(
    await page
      .locator("#field-count")
      .evaluate((el) => el === document.activeElement),
  );
  await page.click('[data-format="flag"]');
  await page.uncheck("#field-sameBack");
  await page.click('[data-line-target="field-backText"]');
  await page
    .locator('[data-line-editor="backText"] textarea')
    .fill("Rückseite");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.deepEqual(errors, []);
  console.log(
    "Line editor passed: relative/custom sizes, shared shrink, wrap inheritance/copies, flags, cut/mirror/raster, inline toggle, add/remove/split, live preview, red validation, edit mapping, reload and inactive styles. Simulated device; no print.",
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    server.kill();
  });
