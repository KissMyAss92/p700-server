// Actual browser UI with explicitly simulated device responses; never a hardware test.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const server = spawn("python3", ["tools/preview.py", "--port", "8071"], {
  stdio: "ignore",
});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
(async () => {
  await delay(600);
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let devicePassword = "123456789",
    browserAuthed = false,
    pausePrepare = false;
  let printerOverride = {};
  const configWrites = [];
  let mcp = { enabled: false, running: false }, digest;

  let chainBlock, blockedJob;
  const jobs = [],
    uploads = new Map();
  let estimateCompletion = false,
    rejectChunk = false,
    loseCommit = false,
    commits = 0;
  const status = () => ({
    ok: true,
    version: "0.2.5",
    api_version: 2,
    hostname: "p700-demo",
    wifi_connected: true,
    wifi_ssid: "Demo-Netz",
    ip: "192.168.1.70",
    ap: false,
    printer: { connected: true, width: 12, jobs, ...printerOverride },
  });
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    let body = {};
    if (req.headers()["content-type"] === "application/json")
      body = req.postDataJSON();
    let result = { ok: true };
    if (path === "/api/status") result = status();
    else if (path === "/api/login") {
      await delay(300);
      browserAuthed = body.password === devicePassword;
      result = browserAuthed
        ? { ok: true, token: "test-session" }
        : { ok: false, error: "Gerätepasswort falsch" };
    } else if (path === "/api/config") {
      if (body.save) {
        configWrites.push(body);
        if (body.password) {
          devicePassword = body.password;
          browserAuthed = false;
        }
      }
      result = {
        ok: true,
        hostname: "p700-demo",
        ssid: "Demo-Netz",
        mcp,
        repository: "https://gitea.example.org/Niun/p700-server",
      };
    } else if (path === "/api/mcp") {
      if (body.action === "enable") {
        assert.deepEqual(Object.keys(body).sort(), ["action", "digest"]);
        digest = body.digest;
        mcp = { enabled: true, running: true, url: "https://p700-demo.local/mcp", certificate: "Demo-PEM" };
      } else {
        assert.equal(body.action, "disable");
        mcp = { enabled: false, running: false };
      }
      result = { ok: true, ...mcp };
    } else if (path === "/api/update")
      result = {
        ok: true,
        installed_version: "0.2.5",
        api_version: 2,
        phase: "idle",
      };
    else if (path === "/api/jobs/prepare") {
      if (chainBlock && !body.confirm_band_cleared) {
        blockedJob = body;
        return route.fulfill({ json: {
          ok: false, error_code: chainBlock, error: "Band prüfen",
          discard_token: "test-token",
        } });
      }
      if (chainBlock) {
        assert.deepEqual(body, {
          ...blockedJob, confirm_band_cleared: true, discard_token: "test-token",
        });
        chainBlock = null;
      }
      uploads.set(body.id, { ...body, data: Buffer.alloc(0) });
      result = { ok: true, id: body.id, state: "receiving" };
    } else if (path === "/api/jobs/data") {
      const u = uploads.get(req.headers()["x-p700-job"]);
      assert.ok(u);
      assert.equal(Number(req.headers()["x-p700-offset"]), u.data.length);
      if (rejectChunk)
        result = { ok: false, error: "Simulierter Übertragungsfehler" };
      else u.data = Buffer.concat([u.data, req.postDataBuffer()]);
    } else if (path === "/api/jobs/commit") {
      commits++;
      const u = uploads.get(body.id);
      assert.equal(u.bytes, u.data.length);
      const { crc32 } = await import("../web/layout.js");
      assert.equal(crc32(u.data), u.crc32);
      jobs.push({
        id: u.id,
        state: estimateCompletion ? "sent" : "done",
        printed: u.copies,
        copies: u.copies,
      });
      if (loseCommit) {
        await route.abort("failed");
        return;
      }
    } else if (path === "/api/logout") {
      browserAuthed = false;
    } else if (path === "/api/jobs/cancel") {
      uploads.delete(body.id);
      result = { ok: true };
    }
    await route.fulfill({ json: result });
  });
  await page.route("http://127.0.0.1:8071/", async (route) => {
    if (!browserAuthed)
      await route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync("web/login.html", "utf8"),
      });
    else await route.continue();
  });
  await page.goto("http://127.0.0.1:8071");
  assert.equal(await page.locator("#editor").count(), 0);
  assert.ok(
    !(
      await page.evaluate(() =>
        performance.getEntriesByType("resource").map((r) => r.name),
      )
    ).some((n) => n.endsWith("/app.js")),
  );
  await page.fill("#web-password", "wrong-password");
  await page.click("#web-login-submit");
  assert.ok(await page.locator("#web-login-progress").isVisible());
  await page.waitForSelector("#web-login-error:not([hidden])");
  assert.match(await page.locator("#web-login-error").textContent(), /falsch/);
  await page.fill("#web-password", devicePassword);
  await page.click("#web-login-submit");
  await page.waitForSelector("#preview");
  await page.waitForFunction(
    () =>
      document.querySelector("#preview").width > 100 &&
      !document.querySelector("#print").disabled,
  );
  assert.ok(
    !(
      await page.evaluate(() =>
        performance.getEntriesByType("resource").map((r) => r.name),
      )
    ).some((n) => n.includes("/vendor/")),
    "Plain text must not load QR/barcode libraries",
  );
  // A fresh editor must ignore incompatible settings from the previous mode.
  const formats = await browser.newPage({ viewport: { width: 320, height: 800 } });
  await formats.route("**/api/**", (r) => r.fulfill({ json: status() }));
  await formats.goto("http://127.0.0.1:8071");
  const selectFormat = async (type) => {
    await formats.click(`[data-format="${type}"]`);
    await formats.waitForSelector("#print:enabled");
  };
  await selectFormat("wrap");
  await formats.selectOption("#field-sizeMode", "length");
  await formats.fill("#field-length", "37");
  await selectFormat("flag");
  assert.equal(await formats.inputValue("#field-sizeMode"), "circumference");
  assert.equal(await formats.locator("#field-length").count(), 0);
  await formats.fill("#field-circumference", "25");
  await formats.waitForFunction(() => document.querySelector("#dimensions").textContent.startsWith("85.0"));
  await selectFormat("wrap");
  assert.equal(await formats.inputValue("#field-length"), "37");
  await selectFormat("modules");
  await formats.fill("#field-widths", "1,x,1,1");
  await formats.waitForSelector("#preview-error:visible");
  await selectFormat("patch");
  await selectFormat("terminals");
  assert.match(await formats.innerText("#regions"), /Unter 24,5 mm/);
  assert.match(await formats.innerText("#print-hint"), /Von Hand schneiden/);
  await formats.fill("#field-count", "5");
  await formats.waitForSelector("#print:enabled");
  assert.doesNotMatch(await formats.innerText("#print-hint"), /Von Hand/);
  await formats.close();
  const initialResources = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((r) => new URL(r.name).pathname),
  );
  assert.ok(initialResources.includes("/assets/logo.webp"));
  assert.ok(initialResources.includes("/assets/sans-latin.woff"));
  assert.ok(
    !initialResources.some(
      (p) =>
        p.endsWith("-extra.woff") || p.includes("mono-") || p.endsWith(".ttf"),
    ),
  );
  assert.equal(await page.locator("[data-format]").count(), 7);
  assert.equal(
    await page.locator("#field-printQuality, #field-symbol").count(),
    0,
  );
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem("p700-draft")));
  const originalDraft = await draft();
  await page.setViewportSize({ width: 320, height: 844 });
  for (const styled of [false, true]) {
    await page.fill("#field-text", "MCP Test");
    await page.fill("#copies", "3");
    if (styled) await page.click('[data-line-target="field-text"]');
    const reset = page.getByRole("button", { name: "Zurücksetzen", exact: true });
    assert.equal(await reset.count(), 1);
    assert.ok(await reset.evaluate((el) => {
      const next = el.nextElementSibling;
      const a = el.getBoundingClientRect(), b = next.getBoundingClientRect();
      return next.classList.contains("insert-symbol") && a.right <= b.left && a.top === b.top;
    }));
    await reset.click();
    assert.deepEqual(await draft(), { ...originalDraft, text: "MCP Test" });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.fill("#field-text", "ABC");
  await page.locator("#field-text").evaluate((el) => {
    el.focus();
    el.setSelectionRange(1, 1);
  });
  await page.click('[data-symbol-target="field-text"]');
  await page.fill("#symbol-search", "Spannung");
  await page.click('[data-symbol="⚡"]');
  assert.equal(await page.inputValue("#field-text"), "A⚡BC");
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem("p700-draft")).text === "A⚡BC",
  );
  await page.reload();
  await page.waitForSelector("#field-text");
  assert.equal(await page.inputValue("#field-text"), "A⚡BC");
  await page.locator("#field-text").evaluate((el) => {
    el.focus();
    el.setSelectionRange(1, 2);
  });
  await page.click('[data-symbol-target="field-text"]');
  await page.selectOption("#symbol-category", "Pfeile");
  await page.click('[data-symbol="→"]');
  assert.equal(await page.inputValue("#field-text"), "A→BC");
  await page.click('[data-symbol-target="field-text"]');
  await page.keyboard.press("Escape");
  assert.equal(await page.inputValue("#field-text"), "A→BC");
  assert.ok(
    await page
      .locator("#field-text")
      .evaluate((el) => el === document.activeElement),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-symbol-target="field-text"]');
  await page.evaluate(() => document.fonts.ready);
  assert.ok(
    await page
      .locator("#symbol-dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page.screenshot({ path: "docs/images/symbol-picker-mobile.png" });
  await page.click("#symbol-close");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.click('[data-format="faceplate"]');
  await page.fill("#field-fields", "A\nB");
  await page.locator("#field-fields").evaluate((el) => {
    el.focus();
    el.setSelectionRange(2, 2);
  });
  await page.click('[data-symbol-target="field-fields"]');
  await page.click('[data-symbol="⚠"]');
  assert.equal(await page.inputValue("#field-fields"), "A\n⚠B");
  await page.click('[data-format="flag"]');
  await page.uncheck("#field-sameBack");
  await page.fill("#field-backText", "Back");
  await page.locator("#field-backText").evaluate((el) => {
    el.focus();
    el.setSelectionRange(0, 0);
  });
  await page.click('[data-symbol-target="field-backText"]');
  await page.click('[data-symbol="✓"]');
  assert.equal(await page.inputValue("#field-backText"), "✓Back");
  await page.click('[data-format="standard"]');
  await page.fill("#field-text", "P700 Server");
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB verbunden",
  );
  assert.ok(await page.locator("#usb-connection.connected").count());
  printerOverride = { ready: true, status_error: -6 };
  await page.waitForFunction(() =>
    document
      .querySelector("#device-status")
      .textContent.includes("nicht rechtzeitig geantwortet"),
  );
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB verbunden",
  );
  assert.ok(await page.locator("#print").isEnabled());
  printerOverride = { ready: false, status_error: -6 };
  await page.waitForFunction(() => document.querySelector("#print").disabled);
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB verbunden",
  );
  assert.match(
    await page.locator("#print-hint").textContent(),
    /nicht rechtzeitig geantwortet.*Fehler -6/,
  );
  printerOverride = { connected: false, ready: false, width: 0 };
  await page.waitForFunction(
    () =>
      document.querySelector("#usb-connection-text").textContent ===
      "USB nicht verbunden",
  );
  assert.ok(await page.locator("#print").isDisabled());
  printerOverride = {};
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  assert.ok(await page.locator("#field-length").isHidden());
  await page.uncheck("#field-autoLength");
  await page.fill("#field-length", "37");
  await page.check("#field-autoLength");
  assert.ok(await page.locator("#field-length").isHidden());
  await page.uncheck("#field-autoLength");
  assert.equal(await page.inputValue("#field-length"), "37");
  await page.check("#field-autoLength");
  assert.match(await page.locator("#add-queue").textContent(), /Sammeln/);
  assert.ok(await page.locator("#add-queue svg").isVisible());
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  const smoothWidth = await page.locator("#preview").evaluate((c) => c.width);
  const displayWidth = await page
    .locator("#preview")
    .evaluate((c) => c.style.width);
  await page.click("#preview-mode");
  assert.equal(
    await page.locator("#preview").evaluate((c) => c.width),
    smoothWidth / 4,
  );
  assert.equal(
    await page.locator("#preview").evaluate((c) => c.style.width),
    displayWidth,
  );
  assert.equal(
    await page.locator("#preview-mode").getAttribute("aria-pressed"),
    "true",
  );
  await page.click("#preview-mode");
  assert.equal(
    await page.locator("#preview").evaluate((c) => c.width),
    smoothWidth,
  );
  await page.evaluate(async () => {
    const { render } = await import("/render.js");
    const { defaults } = await import("/layout.js");
    await render({ ...defaults(), text: "Ελληνικά Кириллица" });
  });
  assert.ok(
    await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .some((r) => r.name.endsWith("sans-extra.woff")),
    ),
  );
  // Tape detection updates the draft, retains a manual override, and never
  // overwrites the selected width with zero during a lost status response.
  assert.ok(await page.locator("#field-autoTape").isChecked());
  printerOverride = { width: 18 };
  await page.waitForFunction(
    () => document.querySelector("#field-tape").value === "18",
  );
  assert.ok(await page.locator("#field-tape").isDisabled());
  await page.uncheck("#field-autoTape");
  await page.selectOption("#field-tape", "9");
  printerOverride = { width: 24 };
  await page.waitForFunction(() =>
    document.querySelector("#print-hint").textContent.includes("24"),
  );
  assert.equal(await page.inputValue("#field-tape"), "9");
  assert.ok(await page.locator("#print").isDisabled());
  assert.match(await page.locator("#print-hint").textContent(), /Band im P700/);
  await page.check("#field-autoTape");
  assert.equal(await page.inputValue("#field-tape"), "24");
  printerOverride = { connected: false, ready: false, width: 0 };
  await page.waitForFunction(
    () => !document.querySelector("#field-tape").disabled,
  );
  assert.equal(await page.inputValue("#field-tape"), "24");
  printerOverride = {};
  await page.waitForFunction(
    () => document.querySelector("#field-tape").value === "12",
  );
  assert.ok(await page.locator("#field-fontSize").isHidden());

  // Slow older renders must never overwrite the latest edit; change-only
  // controls must also update, and invalid input must mark the retained label.
  const originalText = await page.inputValue("#field-text");
  await page.evaluate(() => {
    const original = document.fonts.load.bind(document.fonts);
    let first = true;
    document.fonts.load = async (...args) => {
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      return original(...args);
    };
    window.restoreFontLoad = () => {
      document.fonts.load = original;
    };
  });
  await page.fill("#field-text", "Vorher");
  await delay(250);
  await page.evaluate(() => {
    const field = document.querySelector("#field-text");
    field.value = "Aktueller Entwurf";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.ok(await page.locator("#preview-progress").isHidden());
  assert.ok(await page.locator("#preview").isVisible());
  await page.waitForFunction(
    () =>
      document.querySelector("#preview-stage").getAttribute("aria-busy") ===
      "false",
  );
  await delay(850);
  await page.evaluate(async () => {
    window.restoreFontLoad();
    const { render } = await import("/render.js");
    const expected = await render(
      JSON.parse(localStorage.getItem("p700-draft")),
      0,
      { preview: true },
    );
    if (
      document.querySelector("#preview").toDataURL() !==
      expected.previewCanvas.toDataURL()
    )
      throw Error("Preview does not show latest edit");
  });
  // Retain image and geometry during a slow update, without an immediate
  // spinner or re-enabling stale output. The indicator lives in the heading.
  const stable = await page
    .locator("#preview")
    .evaluate((el) => el.toDataURL());
  const dimensions = await page.locator("#dimensions").innerText();
  await page.evaluate(() => {
    const original = document.fonts.load.bind(document.fonts);
    const hold = new Promise((resolve) => (window.releasePreview = resolve));
    document.fonts.load = async (...args) => {
      await hold;
      return original(...args);
    };
    window.restoreFontLoad = () => {
      document.fonts.load = original;
    };
  });
  await page.fill("#field-text", "Ruhige Vorschau");
  assert.ok(await page.locator("#preview-progress").isHidden());
  assert.ok(await page.locator("#print").isDisabled());
  assert.ok(await page.locator("#add-queue").isDisabled());
  assert.equal(
    await page.locator("#preview").evaluate((el) => el.toDataURL()),
    stable,
  );
  assert.equal(await page.locator("#dimensions").innerText(), dimensions);
  await page.waitForSelector("#preview-progress:not([hidden])");
  assert.ok(
    await page.locator(".preview-heading #preview-progress").isVisible(),
  );
  assert.equal(
    await page.locator("#preview").evaluate((el) => el.toDataURL()),
    stable,
  );
  await page.evaluate(() => {
    window.releasePreview();
    window.restoreFontLoad();
  });
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  assert.ok(await page.locator("#preview-progress").isHidden());
  // Continuous typing must produce intermediate frames, not wait for a
  // pause. Every input stays below the 200 ms update interval.
  const typing = await page.evaluate(async () => {
    const input = document.querySelector("#field-text");
    const canvas = document.querySelector("#preview");
    let previous = canvas.toDataURL(),
      updates = 0;
    for (let i = 0; i < 24; i++) {
      input.value = "Tippen " + "a".repeat(i + 1);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (
        !document.querySelector("#print").disabled ||
        !document.querySelector("#add-queue").disabled
      )
        throw Error("Stale output enabled while typing");
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (canvas.hidden) throw Error("Preview hidden while typing");
      if (!document.querySelector("#preview-progress").hidden)
        throw Error("Spinner flashes during normal typing");
      const next = canvas.toDataURL();
      if (next !== previous) {
        updates++;
        previous = next;
      }
    }
    return { updates, text: input.value };
  });
  assert.ok(
    typing.updates >= 3,
    `Only ${typing.updates} preview updates during continuous typing`,
  );
  await page.waitForSelector('#preview-stage[data-state="ready"]');
  await page.evaluate(async () => {
    const { render } = await import("/render.js");
    const expected = await render(
      JSON.parse(localStorage.getItem("p700-draft")),
      0,
      { preview: true },
    );
    if (
      document.querySelector("#preview").toDataURL() !==
      expected.previewCanvas.toDataURL()
    )
      throw Error("Final preview misses last typed character");
  });
  const originalPadding = await page.inputValue("#field-padding");
  await page.evaluate(() => {
    const field = document.querySelector("#field-padding");
    field.value = "-1";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForSelector("#preview-error:not([hidden])");
  assert.ok(await page.locator("#preview").isVisible());
  assert.match(
    await page.locator("#preview-error").innerText(),
    /Nicht aktuell/,
  );
  assert.ok(await page.locator("#add-queue").isDisabled());
  assert.ok(await page.locator("#print").isDisabled());
  await page.evaluate((value) => {
    const field = document.querySelector("#field-padding");
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }, originalPadding);
  await page.fill("#field-text", originalText);
  await page.waitForSelector('#preview-stage[data-state="ready"]');

  const typography = await page.evaluate(async () => {
    const { render } = await import("/render.js"),
      { defaults, DOTS, TAPES } = await import("/layout.js");
    const base = defaults();
    for (const autoFont of [true, false]) {
      for (const rotation of [90, 270]) {
        for (const blankOverlap of [true, false]) {
          const repeated = await render({
            ...base,
            type: "wrap",
            sizeMode: "length",
            length: 60,
            repeat: 4,
            text: "LAN\n01",
            fontSize: 2,
            autoFont,
            rotation,
            blankOverlap,
            minFont: 1,
          });
          const fonts = repeated.textLayouts.map((t) => t.fontSize);
          if (
            fonts.length !== 4 ||
            Math.max(...fonts) - Math.min(...fonts) > 0.001
          )
            throw Error("Cable wrap repetitions use different font sizes");
          if (!autoFont && fonts.some((f) => Math.abs(f - 2) > 0.001))
            throw Error("Manual cable wrap font size changed");
        }
      }
    }
    for (const type of [
      "standard",
      "wrap",
      "flag",
      "faceplate",
      "patch",
      "modules",
      "terminals",
    ]) {
      for (const autoFont of [true, false]) {
        for (const rotation of [0, 90]) {
          const result = await render(
            {
              ...base,
              type,
              tape: 24,
              text: "AA\nBB",
              fields: "AA\nAA\nAA",
              rotation,
              autoFont,
              fontSize: 2.5,
              minFont: 1,
              autoLength: false,
              sizeMode: "length",
              length: 60,
              repeat: 3,
              blankOverlap: false,
              repeatGap: 0,
              flagLength: 20,
              count: 3,
              pitch: 22,
              cellWidth: 20,
              widths: "1, 1, 1",
              gap: 0,
            },
            0,
            { preview: true },
          );
          const fonts = result.textLayouts.map((t) => t.fontSize);
          if (type !== "flag" || rotation === 0) {
            if (Math.max(...fonts) - Math.min(...fonts) > 0.001)
              throw Error(`${type}: identical fields use different font sizes`);
          }
          if (!autoFont && fonts.some((f) => Math.abs(f - 2.5) > 0.001))
            throw Error(`${type}: manual font size ignored`);
          for (const t of result.textLayouts)
            if (
              t.width > t.availableWidth + 0.001 ||
              t.height > t.availableHeight + 0.001
            )
              throw Error(`${type}: text exceeds its field`);
        }
      }
    }
    const unequal = await render({
      ...base,
      type: "modules",
      tape: 24,
      text: "",
      fields: "ABCDEFGHIJ\nABCDEFGHIJ",
      count: 2,
      widths: "1, 2",
      pitch: 20,
      minFont: 1,
      rotation: 0,
      autoWrap: false,
    });
    if (!(unequal.textLayouts[1].fontSize > unequal.textLayouts[0].fontSize))
      throw Error("Different module widths should retain independent fitting");
    const single = await render({ ...base, text: "Hg" });
    const multiline = await render({
      ...base,
      text: "Erste Zeile\nZweite Zeile",
    });
    const wide = await render({ ...base, text: "Hg", tape: 24 });
    const manual = await render({
      ...base,
      text: "Hg",
      autoFont: false,
      fontSize: 3.5,
    });
    const fixed = {
      ...base,
      autoLength: false,
      length: 30,
      text: "Netzwerk Anschluss Keller",
    };
    const wrapped = await render(fixed);
    const unwrapped = await render({ ...fixed, autoWrap: false });
    const explicit = await render({ ...fixed, text: "AB CD\nEF GH" });
    const longWord = await render({
      ...fixed,
      text: "ABCDEFGHIJKLMN0123456789",
      length: 20,
    });
    const rotated = await render({ ...fixed, rotation: 90 });
    const manualWrap = await render({
      ...fixed,
      tape: 24,
      autoFont: false,
      fontSize: 3.5,
    });
    for (const r of [
      single,
      multiline,
      wide,
      manual,
      wrapped,
      unwrapped,
      explicit,
      longWord,
      rotated,
      manualWrap,
    ]) {
      for (const t of r.textLayouts)
        if (
          t.width > t.availableWidth + 0.001 ||
          t.height > t.availableHeight + 0.001
        )
          throw Error("Text exceeds printable field");
    }
    // Check actual rendered ink, not just the sizing formula, on every tape.
    for (const tape of Object.keys(TAPES)) {
      const r = await render({
        ...base,
        tape: Number(tape),
        padding: 0.5,
        text: "Hg",
      });
      const pixels = r.canvas
        .getContext("2d")
        .getImageData(0, 0, r.canvas.width, r.canvas.height).data;
      const rows = [];
      for (let y = 0; y < r.canvas.height; y++) {
        for (let x = 0; x < r.canvas.width; x++)
          if (pixels[(y * r.canvas.width + x) * 4] === 0) {
            rows.push(y);
            break;
          }
      }
      const used = rows.at(-1) - rows[0] + 1;
      // Integer font hinting plus the one-bit threshold can leave up to four
      // pixels beyond the requested padding, particularly on 3.5-mm tape.
      if (used < r.canvas.height - DOTS - 4)
        throw Error("Automatic text wastes band height: " + tape);
      if (rows[0] < 2 || rows.at(-1) >= r.canvas.height - 2)
        throw Error("Text clips into padding: " + tape);
    }
    return {
      single: single.fontSize,
      multiline: multiline.fontSize,
      wide: wide.fontSize,
      manual: manual.fontSize,
      wrapped: wrapped.textLayouts[0].lines,
      unwrapped: unwrapped.textLayouts[0].lines,
      explicit: explicit.textLayouts[0].lines,
      longWord: longWord.textLayouts[0].lines,
      manualWrap: manualWrap.textLayouts[0].lines,
    };
  });
  assert.ok(typography.single > 3.5);
  assert.ok(typography.wide > typography.single);
  assert.ok(typography.multiline < typography.single);
  assert.equal(typography.manual, 3.5);
  assert.ok(typography.wrapped.length > 1);
  assert.equal(typography.unwrapped.length, 1);
  assert.ok(typography.explicit.length >= 2);
  assert.equal(typography.explicit.join(" "), "AB CD EF GH");
  assert.ok(typography.longWord.length > 1);
  assert.equal(typography.longWord.join(""), "ABCDEFGHIJKLMN0123456789");
  assert.ok(typography.manualWrap.length > 1);
  // Real canvas fonts, all geometries and content variants, exact bit packing and mirror.
  const quality = await page.evaluate(async () => {
    const { render } = await import("/render.js");
    const { defaults, FORMATS, packRaster } = await import("/layout.js");
    const { buildBatch } = await import("/batch.js");
    const same = (a, b) =>
      a.length === b.length && a.every((v, i) => v === b[i]);
    let formatsChecked = 0;
    for (const type of Object.keys(FORMATS)) {
      const m = { ...defaults(), type, tape: 24, text: "⚠ Notstrom\nLicht" };
      const old = await render(m);
      const detail = await render({ ...m, printQuality: "detail" }, 0, {
        preview: true,
      });
      const exact = await render({ ...m, printQuality: "detail" });
      if (!same(detail.raster, exact.raster))
        throw Error(type + " preview changes print");
      if (
        detail.canvas.width !== old.canvas.width ||
        detail.canvas.height !== old.canvas.height
      )
        throw Error(type + " quality changes dimensions");
      if (
        JSON.stringify(detail.textLayouts) !== JSON.stringify(old.textLayouts)
      )
        throw Error(type + " quality changes layout");
      if (!same(old.raster, detail.raster))
        throw Error(type + " obsolete quality flag changes raster");
      formatsChecked++;
      buildBatch([
        { tape: 24, dots: detail.plan.widthDots, raster: detail.raster },
      ]);
      const data = detail.canvas
        .getContext("2d")
        .getImageData(0, 0, detail.canvas.width, detail.canvas.height).data;
      if (
        !same(
          detail.raster,
          packRaster(
            data,
            detail.canvas.width,
            detail.plan.pins,
            detail.plan.offset,
          ),
        )
      )
        throw Error(type + " pixels differ from transmitted data");
    }
    for (const content of ["qr", "barcode"]) {
      const m = {
        ...defaults(),
        tape: 24,
        text: "",
        code: "12345",
        content,
        length: 70,
        autoLength: false,
      };
      const old = await render(m);
      const detail = await render({
        ...m,
        printQuality: "detail",
        imageDither: true,
      });
      if (!same(old.raster, detail.raster))
        throw Error(content + " changed by quality mode");
    }
    const picture = document.createElement("canvas");
    picture.width = picture.height = 64;
    const pic = picture.getContext("2d");
    pic.fillStyle = "#888";
    pic.fillRect(0, 0, 64, 64);
    const imageModel = {
      ...defaults(),
      tape: 24,
      text: "",
      content: "image",
      image: picture.toDataURL(),
      printQuality: "detail",
    };
    const flat = await render(imageModel);
    const dotted = await render({ ...imageModel, imageDither: true });
    if (same(flat.raster, dotted.raster) || !dotted.raster.some(Boolean))
      throw Error("Image dithering must create print pixels for gray input");
    const mirrored = await render({
      ...imageModel,
      imageDither: true,
      mirror: true,
    });
    for (let x = 0; x < dotted.canvas.width; x++)
      for (let b = 0; b < 16; b++)
        if (
          dotted.raster[x * 16 + b] !==
          mirrored.raster[(dotted.canvas.width - x - 1) * 16 + b]
        )
          throw Error("Quality image mirroring differs from print raster");
    return formatsChecked;
  });
  assert.equal(quality, 7, "all formats use detail rendering by default");
  const rendered = await page.evaluate(async () => {
    const { render } = await import("/render.js"),
      { defaults, FORMATS, packRaster } = await import("/layout.js");
    const out = [];
    async function checkSmooth(m) {
      const exact = await render(m),
        smooth = await render(m, 0, { preview: true });
      if (
        exact.raster.length !== smooth.raster.length ||
        !exact.raster.every((v, i) => v === smooth.raster[i])
      )
        throw Error("Smooth preview changed printer bytes: " + m.type);
      if (
        exact.fontSize !== smooth.fontSize ||
        JSON.stringify(exact.plan) !== JSON.stringify(smooth.plan)
      )
        throw Error("Smooth preview changed fitting or layout");
      if (
        smooth.previewCanvas.width > 8192 ||
        smooth.previewCanvas.width * smooth.previewCanvas.height > 2000000
      )
        throw Error("Preview memory limit exceeded");
      return smooth;
    }
    const { buildBatch, MIN_AUTO_DOTS } = await import("/batch.js");
    // Exercise the real raster and cutter path for every format and TZe width.
    for (const type of Object.keys(FORMATS)) {
      for (const tape of [4, 6, 9, 12, 18, 24]) {
        for (const cut of [false, true]) {
          for (const frame of [false, true]) {
            for (const mirror of [false, true]) {
              const cable = type === "wrap";
              const terminal = type === "terminals";
              const r = await render({
                ...defaults(), type, tape, cut, frame, mirror,
                text: cable ? "LAN 01" : "A", fields: "1\n2\n3\n4",
                rotation: cable || terminal ? 90 : 0,
                fontSize: 2.5, pitch: terminal ? 5.2 : 18,
              });
              const item = { tape, dots: r.plan.widthDots, raster: r.raster };
              const batch = buildBatch([item, item], { automatic: cut });
              const auto = cut && !terminal; // Four 5.2 mm terminals stay short.
              if (!r.raster.some(Boolean) || batch.mode !== (auto ? "automatic" : "manual"))
                throw Error(`Unexpected raster or cut mode: ${type}, ${tape} mm`);
              if (auto && (batch.pages.length !== 2 ||
                  batch.pages[0].bytes / 16 + 28 !== item.dots))
                throw Error("Automatic cut changed length: " + type);
              if (cable && cut && item.dots !== MIN_AUTO_DOTS)
                throw Error("Cable wrap did not reach minimum cut length");
            }
          }
        }
      }
    }
    for (const blankOverlap of [true, false]) {
      const r = await checkSmooth({
        ...defaults(), type: "wrap", text: "A", frame: true, blankOverlap,
        sizeMode: "circumference", circumference: 23, overlap: 1,
      });
      buildBatch([{ tape: 12, dots: r.plan.widthDots, raster: r.raster }]);
    }
    // A short automatically sized label must create a cutter page per copy,
    // without dashed boundaries. Borders also keep the compensation area white.
    for (const frame of [false, true]) {
      const r = await render({ ...defaults(), text: "A", frame });
      if (r.plan.widthDots < MIN_AUTO_DOTS)
        throw Error("Automatic label is too short to cut");
      const label = { tape: 12, dots: r.plan.widthDots, raster: r.raster };
      const copies = buildBatch([label, label, label]);
      if (copies.mode !== "automatic" || copies.pages.length !== 3)
        throw Error("Copies lost individual cuts");
      const noGuides = buildBatch([label, label, label], { guides: false });
      if (!copies.raster.every((v, i) => v === noGuides.raster[i]))
        throw Error("Automatic cuts added manual guides");
    }
    const short = await render({
      ...defaults(),
      text: "A",
      autoLength: false,
      length: 15,
    });
    if (
      buildBatch([
        { tape: 12, dots: short.plan.widthDots, raster: short.raster },
      ]).mode !== "manual"
    )
      throw Error("Fixed short length was enlarged");
    for (const type of Object.keys(FORMATS)) {
      const r = await render({
        ...defaults(),
        type,
        text: "A",
        fields: "A\nB\nC\nD",
        fontSize: 2.5,
      });
      if (!r.raster.some(Boolean)) throw Error(type + " empty");
      await checkSmooth({
        ...defaults(),
        type,
        text: "Abc",
        fields: "Abc\nB\nC\nD",
        fontSize: 2.5,
        mirror: true,
        fieldCuts: true,
        foldMarks: true,
      });
      out.push(type);
    }
    for (const content of ["qr", "barcode"]) {
      const m = {
        ...defaults(),
        content,
        code: content === "qr" ? "P700" : "1234",
        text: content === "qr" ? "" : "P700",
        tape: 24,
        autoLength: false,
        length: 100,
      };
      const r = await render(m);
      await checkSmooth(m);
      if (!r.raster.some(Boolean)) throw Error(content + " empty");
      out.push(content);
    }
    const png = document.createElement("canvas");
    png.width = 12;
    png.height = 12;
    png.getContext("2d").fillRect(0, 0, 6, 12);
    await render({
      ...defaults(),
      content: "image",
      image: png.toDataURL(),
      text: "A",
    });
    out.push("image");
    await checkSmooth({
      ...defaults(),
      content: "image",
      image: png.toDataURL(),
      text: "A",
    });
    const softened = await checkSmooth({
      ...defaults(),
      text: "Schöne Schrift",
      bold: true,
      italic: true,
      underline: true,
    });
    const rgba = softened.previewCanvas
      .getContext("2d")
      .getImageData(
        0,
        0,
        softened.previewCanvas.width,
        softened.previewCanvas.height,
      ).data;
    if (!rgba.some((v, i) => i % 4 === 0 && v > 0 && v < 255))
      throw Error("Smooth text lacks antialiasing");
    await checkSmooth({
      ...defaults(),
      autoLength: false,
      length: 1000,
      tape: 24,
      text: "Lang",
    });
    for (const type of ["wrap", "flag"]) {
      const plain = await render({
        ...defaults(),
        type,
        text: "A",
        fieldCuts: false,
      });
      const marked = await render({
        ...defaults(),
        type,
        text: "A",
        fieldCuts: true,
      });
      if (!plain.raster.every((v, i) => v === marked.raster[i]))
        throw Error("Unexpected cut guides in " + type);
    }
    const fieldModel = {
      ...defaults(),
      type: "faceplate",
      count: 2,
      length: 60,
      fields: "A\nB",
    };
    const fields = await render({ ...fieldModel, fieldCuts: true }),
      unmarked = await render(fieldModel);
    if (fields.raster.every((v, i) => v === unmarked.raster[i]))
      throw Error("Field guides missing");
    const normal = await render({ ...defaults(), text: "Test" }),
      mirror = await render({ ...defaults(), text: "Test", mirror: true });
    for (let x = 0; x < normal.canvas.width; x++)
      for (let b = 0; b < 16; b++)
        if (
          normal.raster[x * 16 + b] !==
          mirror.raster[(normal.canvas.width - 1 - x) * 16 + b]
        )
          throw Error("Mirror mismatch");
    const reconstructed = packRaster(
      normal.canvas
        .getContext("2d")
        .getImageData(0, 0, normal.canvas.width, normal.canvas.height).data,
      normal.canvas.width,
      normal.plan.pins,
      normal.plan.offset,
    );
    if (!reconstructed.every((v, i) => v === normal.raster[i]))
      throw Error("Preview mismatch");
    try {
      await render({ ...defaults(), content: "qr", tape: 6 });
      throw Error("should reject QR");
    } catch (e) {
      if (e.message === "should reject QR") throw e;
    }
    return out;
  });
  console.log("Canvas formats and content:", rendered.join(", "));
  // Browser settings are directly reachable and survive a reload.
  await page.click("#settings-link");
  assert.equal(new URL(page.url()).hash, "#settings");
  await page.reload();
  await page.waitForSelector("#device:not([hidden])");
  await page.click("#mcp-enable");
  await page.waitForSelector("#mcp-token-row:not([hidden])");
  const token = await page.inputValue("#mcp-token");
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(digest, require("node:crypto").createHash("sha256").update(token).digest("hex"));
  await page.click("#mcp-enable");
  await page.waitForFunction((old) => document.getElementById("mcp-token").value.length === 64 &&
    document.getElementById("mcp-token").value !== old, token);
  await page.click("#mcp-disable");
  await page.waitForSelector("#mcp-disable", {state:"hidden"});
  assert.equal(await page.inputValue("#mcp-token"), "");

  assert.match(
    await page.locator("#http-notice").innerText(),
    /unverschlüsseltes HTTP/,
  );
  assert.ok(await page.locator("#login-button").isHidden());
  await page.waitForFunction(
    () => document.querySelector("#hostname").value === "p700-demo",
  );
  await page.fill("#ssid", "Demo-Neu");
  await page.fill("#wifi-password", "demo-wifi-password");
  await page.click("#save-wifi");
  await page.waitForFunction(
    () => document.querySelector("#wifi-password").value === "",
  );
  assert.equal(configWrites.at(-1).ssid, "Demo-Neu");
  assert.equal(configWrites.at(-1).wifi_password, "demo-wifi-password");
  const writesBeforePassword = configWrites.length;
  await page.click("#save-password");
  await page.waitForFunction(() =>
    document.querySelector("#message").textContent.includes("mindestens 8"),
  );
  assert.equal(configWrites.length, writesBeforePassword);
  await page.fill("#new-password", "demo-new-password");
  await page.fill("#confirm-password", "different-password");
  await page.click("#save-password");
  await page.waitForFunction(() =>
    document.querySelector("#message").textContent.includes("stimmen nicht"),
  );
  assert.equal(configWrites.length, writesBeforePassword);
  await page.fill("#confirm-password", "demo-new-password");
  await page.click("#save-password");
  await page.waitForSelector("#web-password");
  assert.equal(devicePassword, "demo-new-password");
  await page.fill("#web-password", "demo-new-password");
  await page.click("#web-login-submit");
  await page.waitForSelector("#settings-link").catch(async (error) => {
    console.error(
      "Login navigation failed",
      page.url(),
      await page.locator("body").innerText(),
    );
    throw error;
  });
  await page.click("[data-view=editor]");
  await page
    .waitForFunction(() => !document.querySelector("#print").disabled)
    .catch(async (e) => {
      console.error(
        await page.evaluate(() => ({
          error: document.querySelector("#preview-error").textContent,
          hint: document.querySelector("#print-hint").textContent,
          draft: localStorage.getItem("p700-draft"),
        })),
      );
      throw e;
    });
  chainBlock = "chain_position_unknown";
  await page.click("#print");
  await page.waitForSelector("#chain-dialog[open]");
  assert.ok(await page.isDisabled("#chain-continue"));
  await page.keyboard.press("Escape");
  await page.waitForSelector("#print:enabled");
  assert.equal(commits, 0);
  assert.equal(uploads.size, 0);
  pausePrepare = true;
  await page.click("#print");
  await page.waitForSelector("#print-progress:not([hidden])");
  assert.ok(await page.locator("#print .spinner").isVisible());
  assert.ok(await page.locator("#print").isDisabled());
  pausePrepare = false;
  await page.check("#chain-clear");
  await page.click("#chain-continue");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("Druck vom Gerät bestätigt"),
  );
  assert.equal(commits, 1);
  assert.equal(jobs.length, 1);
  rejectChunk = true;
  const before = uploads.size;
  await page.click("#print");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("Simulierter Übertragungsfehler"),
  );
  assert.equal(uploads.size, before);
  assert.equal(commits, 1);
  rejectChunk = false;
  loseCommit = true;
  await page.click("#print");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("kein automatischer Neudruck"),
  );
  await delay(500);
  assert.equal(commits, 2);
  loseCommit = false;
  await page.click("#save-template");
  await page.fill("#template-name", "Browserprüfung");
  await page.click("#name-dialog button[value=save]");
  await page.click("[data-view=templates]");
  assert.equal(
    await page.locator("#template-list h2").textContent(),
    "Browserprüfung",
  );
  await page.click('#template-list button:text-is("Öffnen")');
  const download = page.waitForEvent("download");
  await page.click("#export-label");
  const d = await download;
  assert.equal(d.suggestedFilename(), "p700-etikett.json");
  await page.click('summary:text-is("Nummernserie & Daten")');
  await page.setInputFiles("#csv-input", {
    name: "labels.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("LAN 10;1\nLAN 11;2"),
  });
  await delay(300);
  assert.equal(await page.inputValue("#field-text"), "LAN 10");
  assert.ok(await page.locator("#csv-active").isVisible());
  await page.reload();
  await page.waitForSelector("#csv-active");
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("p700-draft")).csvLabels,
    ),
    ["LAN 10", "LAN 11"],
  );
  await page.fill("#field-text", "LAN 12");
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("p700-draft")).csvLabels,
    ),
    ["LAN 12", "LAN 11"],
  );
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  await page.click("#print");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("Druck vom Gerät bestätigt"),
  );
  assert.equal(commits, 3);
  // The collection is local and must not send a job before explicit start.
  await page.click("#reset");
  await delay(250);
  await page.uncheck("#field-autoLength");
  await page.fill("#field-length", "20");
  await page.fill("#field-text", "LAN 01");
  await delay(250);
  const beforeQueue = commits;
  await page.click("#add-queue");
  await page.waitForFunction(
    () => document.querySelector("#queue-count").textContent === "1",
  );
  await page.fill("#field-text", "LAN 02");
  await delay(250);
  await page.click("#add-queue");
  await page.waitForFunction(
    () => document.querySelector("#queue-count").textContent === "2",
  );
  assert.equal(commits, beforeQueue);
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("p700-queue"))[0].model.text,
    ),
    "LAN 01",
  );
  await page.reload();
  await page.click("[data-view=queue]");
  await page.waitForFunction(() =>
    document
      .querySelector("#queue-summary")
      .textContent.includes("Feste Länge unter 24,5 mm"),
  );
  assert.equal(await page.locator(".queue-item").count(), 2);
  for (const card of await page.locator(".queue-item").all()) {
    assert.ok(await card.locator(".queue-thumbnail").isVisible());
    assert.match(
      await card.locator(".queue-length").textContent(),
      /Länge \d+\.\d mm/,
    );
    assert.ok(
      await card.locator("canvas").evaluate((c) => c.width > 0 && c.height > 0),
    );
  }
  await page
    .locator(".queue-item")
    .first()
    .getByRole("button", { name: "↓", exact: true })
    .click();
  assert.equal(
    await page
      .locator(".queue-item")
      .first()
      .locator("p")
      .first()
      .textContent(),
    "LAN 02",
  );
  await page.locator(".queue-item").first().locator("input").fill("2");
  await page.locator(".queue-item").first().locator("input").press("Tab");
  await page.waitForFunction(
    () =>
      document.querySelector("#queue-count").textContent === "3" &&
      !document.querySelector("#queue-print").disabled,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const b = document.createElement("div");
    b.id = "simulation";
    b.textContent = "VORSCHAU · SIMULIERTER DRUCKER";
    b.style =
      "position:fixed;top:3px;right:3px;z-index:50;font:9px sans-serif;background:#111;color:#ccc";
    document.body.append(b);
  });
  await page.setViewportSize({ width: 390, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: "docs/images/queue-mobile.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  estimateCompletion = true;
  chainBlock = "chain_open";
  await page.click("#queue-print");
  await page.waitForSelector("#chain-dialog[open]");
  assert.match(await page.textContent("#chain-help"), /BOOT/);
  assert.ok(await page.isDisabled("#chain-continue"));
  assert.ok(await page.evaluate(() => {
    const d = document.querySelector("#chain-dialog");
    return d.scrollWidth <= d.clientWidth && d.offsetWidth <= innerWidth;
  }));
  await page.check("#chain-clear");
  await page.click("#chain-continue");
  await page.waitForFunction(
    () => document.querySelector("#queue-count").textContent === "0",
  );
  assert.equal(commits, beforeQueue + 1);
  assert.ok(
    (await page.locator("#message").textContent()).includes(
      "zeitlich geschätzt",
    ),
  );
  estimateCompletion = false;
  const stack = [...uploads.values()].at(-1);
  assert.equal(stack.batch_version, 1);
  assert.deepEqual(stack.pages, [
    { bytes: (3 * Math.ceil((20 * 180) / 25.4) + 1) * 16, labels: 3 },
  ]);
  // An uncertain queued commit survives reload and blocks accidental resubmission.
  await page.click("[data-view=editor]");
  await page.click("#reset");
  await delay(250);
  await page.click("#add-queue");
  await page.click("[data-view=queue]");
  await page.waitForFunction(
    () => !document.querySelector("#queue-print").disabled,
  );
  loseCommit = true;
  await page.click("#queue-print");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("kein automatischer Neudruck"),
  );
  const uncertain = commits;
  await page.reload();
  await page.click("[data-view=queue]");
  await delay(300);
  assert.ok(await page.locator("#queue-print").isDisabled());
  assert.ok(await page.locator("#queue-warning").isVisible());
  assert.equal(commits, uncertain);
  loseCommit = false;
  page.once("dialog", (d) => d.accept());
  await page.click("#queue-clear");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.click("[data-view=editor]");

  // Fresh screenshots contain a visible simulation marker and no claim of connected hardware.
  await page.click("#reset");
  await delay(300);
  await page.evaluate(() => {
    const b = document.createElement("div");
    b.textContent = "VORSCHAU · SIMULIERTER DRUCKER";
    b.style =
      "position:fixed;right:8px;top:4px;z-index:50;font:9px sans-serif;color:#bbb;background:#111;padding:3px 7px;border-radius:4px";
    b.id = "simulation";
    document.body.append(b);
    document.querySelector("#message").hidden = true;
  });
  fs.mkdirSync("docs/images", { recursive: true });
  fs.mkdirSync("test-results", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.screenshot({ path: "docs/images/editor-desktop.png" });
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await delay(100);
    const settingsBox = await page.locator("#settings-link").boundingBox();
    const connectionBox = await page.locator("#connection").boundingBox();
    assert.ok(
      settingsBox.x + settingsBox.width <= connectionBox.x + 1,
      "settings left of connection",
    );
    assert.ok(
      Math.abs(settingsBox.y - connectionBox.y) < 1,
      "settings in connection header row",
    );
    for (const view of ["editor", "templates", "device", "queue"]) {
      await page.click(`[data-view=${view}]`);
      await delay(100);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${width} ${view} horizontal overflow`,
      );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("[data-view=editor]");
  await page.click("[data-format=wrap]");
  await page.waitForFunction(() =>
    document.querySelector("#dimensions").textContent.startsWith("24.6") &&
    document.querySelector("#regions").textContent.includes("5.7 mm"),
  );
  await page.screenshot({ path: "docs/images/editor-mobile.png" });
  await page.click("[data-format=standard]");
  await page.check("#field-autoLength");
  await page.fill("#field-text", "Netzwerkschrank\nSwitch 01");
  await page.waitForFunction(
    () =>
      document.querySelector("#print-summary").textContent === "Standard" &&
      !document.querySelector("#print").disabled,
  );
  await page
    .locator("#field-text")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: "docs/images/editor-input-mobile.png" });
  if (await page.isVisible("#finish-text")) await page.click("#finish-text");
  await page.click("[data-view=device]");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "docs/images/device-mobile.png" });
  // Opening a numbered queue entry must preserve its position in the series.
  await page.evaluate(async () => {
    const { defaults } = await import("/layout.js");
    const m = { ...defaults(), sequence: true, start: 10, step: 2 };
    localStorage.setItem(
      "p700-queue",
      JSON.stringify([{ id: "review-series", model: m, index: 3, copies: 2 }]),
    );
    localStorage.removeItem("p700-queue-flight");
  });
  await page.reload();
  await page.click("[data-view=queue]");
  await page.waitForFunction(
    () => !document.querySelector("#queue-print").disabled,
  );
  assert.ok(await page.locator("#queue-guides").isDisabled());
  printerOverride = { width: 24 };
  await page.waitForFunction(
    () => document.querySelector("#queue-print").disabled,
  );
  await page.waitForFunction(() =>
    document.querySelector("#queue-warning").textContent.includes("eingelegt"),
  );
  printerOverride = {};
  await page
    .locator(".queue-item")
    .getByRole("button", { name: "Im Editor öffnen", exact: true })
    .click();
  assert.equal(await page.inputValue("#field-start"), "16");
  assert.equal(await page.inputValue("#copies"), "2");
  await page.fill("#copies", "3");
  await page.reload();
  assert.equal(await page.inputValue("#copies"), "3");
  await page.click("[data-view=device]");
  await page.click("#logout-button");
  await page.waitForSelector("#web-password");
  assert.equal(await page.locator("#editor").count(), 0);
  await page.fill("#web-password", devicePassword);
  await page.click("#web-login-submit");
  await page.waitForSelector("#settings-link").catch(async (error) => {
    console.error(
      "Login navigation failed",
      page.url(),
      await page.locator("body").innerText(),
    );
    throw error;
  });
  // Already loaded editor can survive a temporary device/network loss.
  await page.unroute("**/api/**");
  await page.reload();
  await delay(400);
  assert.equal(
    await page.locator("#connection-text").textContent(),
    "Nicht verbunden",
  );
  assert.ok(await page.locator("#print").isDisabled());
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB unbekannt",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser passed: render, HTTP print+CRC, failed transfer cleanup, uncertain commit without retry, templates, CSV batch, persistent/reordered collection, manual strip with exact lengths, uncertain queue commit, offline, 1440/390/360/320 px.",
  );
  fs.writeFileSync(
    "test-results/browser.json",
    JSON.stringify(
      {
        passed: true,
        formats: rendered,
        viewports: [1440, 390, 360, 320],
        hardware: false,
      },
      null,
      2,
    ),
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    server.kill();
  });
