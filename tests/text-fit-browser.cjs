const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const server = spawn("python3", ["tools/preview.py", "--port", "8081"], {
  stdio: "ignore",
});
let browser;
(async () => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("**/api/**", (route) =>
    route.fulfill({
      json: { ok: true, printer: { connected: false, jobs: [] } },
    }),
  );
  await page.goto("http://127.0.0.1:8081");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.equal(await page.inputValue("#field-padding"), "0");
  const result = await page.evaluate(async () => {
    const { render } = await import("/render.js");
    const { defaults, FORMATS } = await import("/layout.js");
    const base = {
      ...defaults(),
      tape: 6,
      autoTape: false,
      text: "Licht",
      autoFont: false,
      fontSize: 3,
    };
    const ok = await render(base);
    const failure = async (model) => {
      try {
        await render(model);
      } catch (error) {
        return {
          code: error.code,
          fields: error.fields,
          message: error.message,
        };
      }
      throw Error("Expected a fit error");
    };
    const padded = await failure({ ...base, padding: 1 });
    const styled = await failure({
      ...base,
      padding: 1,
      lineFormats: {
        text: {
          enabled: true,
          base: 3,
          fit: false,
          styles: [{ size: "normal", bold: true }],
        },
      },
    });
    const modes = {};
    for (const type of Object.keys(FORMATS)) {
      modes[type] = await failure({
        ...defaults(),
        type,
        tape: 6,
        fontSize: 30,
        autoFont: false,
        autoLength: false,
        autoWrap: false,
        padding: 0,
        rotation: type === "wrap" ? 90 : 0,
      });
    }
    return {
      availableHeight: ok.textLayouts[0].availableHeight,
      padded,
      styled,
      modes,
      base,
    };
  });
  assert.ok(Math.abs(result.availableHeight - (32 * 25.4) / 180) < 0.001);
  for (const error of [result.padded, result.styled]) {
    assert.equal(error.code, "TEXT_FIT");
    assert.match(error.message, /Texthöhe: .* mm benötigt, .* mm verfügbar/);
    assert.match(error.message, /Innenabstand verringern/);
    assert.ok(error.fields.includes("padding"));
  }
  assert.ok(result.styled.fields.includes("text.0.size"));
  for (const error of Object.values(result.modes)) {
    assert.equal(error.code, "TEXT_FIT");
    assert.match(
      error.message,
      /Text(breite|höhe): .* mm benötigt, .* mm verfügbar/,
    );
    assert.ok(!error.fields.includes("padding"));
    assert.ok(!error.message.includes("Innenabstand verringern"));
  }
  // Existing saved padding survives the new default. Fit errors open and mark
  // the responsible control, then clear when the user corrects the spacing.
  await page.evaluate(
    (base) =>
      localStorage.setItem(
        "p700-draft",
        JSON.stringify({ ...base, padding: 1 }),
      ),
    result.base,
  );
  await page.reload();
  await page.waitForSelector('#preview-stage[data-state="invalid"]');
  assert.equal(await page.inputValue("#field-padding"), "1");
  assert.equal(
    await page.getAttribute("#field-padding", "aria-invalid"),
    "true",
  );
  assert.ok(await page.isVisible("#field-padding"));
  assert.ok(await page.isDisabled("#add-queue"));
  assert.match(await page.locator("#preview-error").innerText(), /Texthöhe/);
  await page.fill("#field-padding", "0");
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.equal(await page.getAttribute("#field-padding", "aria-invalid"), null);
  assert.ok(await page.isEnabled("#add-queue"));
  await page.reload();
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.equal(await page.inputValue("#field-padding"), "0");
  console.log(
    "Text fit passed: fresh zero margin, retained saved margin, 6 mm / 3 mm actual canvas fit, measured errors in seven modes, styled rows, padding highlight and recovery. Simulated device; no print.",
  );
})()
  .finally(async () => {
    await browser?.close();
    server.kill();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
