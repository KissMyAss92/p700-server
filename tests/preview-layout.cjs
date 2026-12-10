const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const server = spawn("python3", ["tools/preview.py", "--port", "8077"], {
  stdio: "ignore",
});
let browser;
(async () => {
  await new Promise((r) => setTimeout(r, 400));
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", (r) =>
    r.fulfill({
      json: {
        ok: true,
        api_version: 2,
        version: "Demo",
        hostname: "Demo",
        printer: { connected: true, ready: true, width: 24, jobs: [] },
      },
    }),
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      "p700-draft",
      JSON.stringify({
        schema: 1,
        type: "standard",
        text: "Notstrom\nLicht",
        autoTape: false,
        tape: 24,
        autoLength: false,
        length: 50,
        padding: 0.5,
      }),
    ),
  );
  await page.goto("http://127.0.0.1:8077");
  const ready = () =>
    page.waitForSelector('#preview-stage[data-state="ready"]');
  await ready();
  const preview = page.locator(".preview-card"),
    editor = page.locator(".editor-card");
  assert.equal(await page.locator("#preview-info, #cutting-note").count(), 0);
  const p = await preview.boundingBox(),
    e = await editor.boundingBox();
  assert.ok(Math.abs(p.width - e.width) < 1 && p.y + p.height < e.y);
  for (const format of [
    "standard",
    "wrap",
    "faceplate",
    "flag",
    "patch",
    "modules",
    "terminals",
  ]) {
    await page.click(`[data-format="${format}"]`);
    const input = page.locator("#text-fields textarea").first();
    const text = await input.boundingBox(),
      tape = await page.locator("#field-tape").boundingBox();
    assert.ok(text.y < tape.y, `${format}: text must precede tape`);
  }
  await page.click('[data-format="standard"]');
  for (const tape of ["6", "24"]) {
    await page.selectOption("#field-tape", tape);
    await ready();
    const fit = await page.locator("#preview").evaluate((c) => ({
      w: parseFloat(c.style.width),
      h: parseFloat(c.style.height),
      ratio: c.width / c.height,
      available: c.parentElement.clientWidth,
    }));
    assert.ok(Math.abs(fit.w / fit.h - fit.ratio) < 0.001);
    assert.ok(fit.w <= fit.available && fit.h <= 140.01);
  }
  // A reduced viewport models adjustResize / the space above a soft keyboard.
  fs.mkdirSync("test-results", { recursive: true });
  for (const width of [390, 320]) {
    await page.reload();
    await ready();
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(50);
    await page.setViewportSize({ width, height: 400 });
    await page.locator("#field-text").focus();
    await page.waitForFunction(() =>
      document.body.classList.contains("editing-label"),
    );
    await page.waitForTimeout(150);
    const box = await preview.boundingBox(),
      field = await page.locator("#field-text").boundingBox();
    assert.ok(
      box.y >= -1 && box.y + box.height <= 400,
      `preview not visible: ${JSON.stringify(box)}`,
    );
    assert.ok(
      field.y >= box.y + box.height - 1 && field.y + field.height <= 401,
      `input not visible: ${JSON.stringify({ box, field })}`,
    );
    assert.ok(await page.isVisible("#finish-text"));
    assert.ok(await page.isHidden("#print-bar"));
    await page.fill("#field-text", "Notstrom\nLicht");
    await ready();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: `test-results/keyboard-viewport-${width}.png`,
    });
    // Android Back closes the IME without blurring the textarea.
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(
      () => !document.body.classList.contains("editing-label"),
    );
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "field-text",
    );
    assert.ok(await page.isVisible("#print-bar"));
    await page.evaluate(() => window.nativeKeyboardChanged(true));
    await page.waitForFunction(() =>
      document.body.classList.contains("editing-label"),
    );
    await page.evaluate(() => window.nativeKeyboardChanged(false));
    await page.waitForFunction(
      () => !document.body.classList.contains("editing-label"),
    );
    assert.ok(await page.isVisible("#print-bar"));
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForFunction(
      () => !document.body.classList.contains("editing-label"),
    );
    assert.ok(await page.isVisible("#print-bar"));
  }
  await page.reload();
  await ready();
  await page.setViewportSize({ width: 390, height: 400 });
  await page.click('[data-line-target="field-text"]');
  await page.locator('[aria-label="Text Zeile 2"]').focus();
  await page.waitForTimeout(150);
  const box = await preview.boundingBox(),
    row = await page.locator('[aria-label="Text Zeile 2"]').boundingBox();
  assert.ok(
    row.y >= box.y + box.height - 1 && row.y + row.height <= 401,
    "inline row and preview must fit together",
  );
  await page.click("#finish-text");
  // Chrome may pan a smaller visual viewport instead of resizing the layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "offsetTop", {
      configurable: true,
      value: 80,
    });
    Object.defineProperty(visualViewport, "height", {
      configurable: true,
      value: 320,
    });
  });
  await page.locator('[aria-label="Text Zeile 2"]').focus();
  await page.waitForTimeout(150);
  const pannedPreview = await preview.boundingBox();
  const pannedField = await page
    .locator('[aria-label="Text Zeile 2"]')
    .boundingBox();
  assert.ok(
    pannedPreview.y >= 79 && pannedPreview.y + pannedPreview.height <= 401,
  );
  assert.ok(
    pannedField.y >= pannedPreview.y + pannedPreview.height - 1 &&
      pannedField.y + pannedField.height <= 401,
  );
  await page.click("#finish-text");
  await page.evaluate(() => {
    delete visualViewport.offsetTop;
    delete visualViewport.height;
    window.dispatchEvent(new Event("resize"));
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-line-target="field-text"]');
  await ready();
  await preview.evaluate((el) =>
    scrollTo(0, el.getBoundingClientRect().top + scrollY - 16),
  );
  await page.screenshot({ path: "test-results/preview-text-mobile.png" });
  assert.deepEqual(errors, []);
  console.log(
    "Preview layout passed: full width, all text fields before tape, 6/24 mm proportional fit, 390/320 x 400 keyboard viewport, inline rows, finish button and navigation restoration. Keyboard space simulated; no physical Android test.",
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
