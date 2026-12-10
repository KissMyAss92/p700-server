// Simulated hardware errors; never connects to a real printer.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const server = spawn("python3", ["tools/preview.py", "--port", "8079"], {
  stdio: "ignore",
});
let browser;
(async () => {
  await new Promise((r) => setTimeout(r, 400));
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = "9170f4ec82567d6ec314e69e3e47d749";
  let printer = {
    connected: true,
    ready: true,
    width: 18,
    media_type: 3,
    error1: 8,
    error2: 0,
    jobs: [
      {
        id,
        state: "error",
        error:
          "Druckerfehler -9; Ausgabe prüfen, nicht automatisch wiederholen",
        printed: 1,
        copies: 4,
        estimated: true,
      },
    ],
  };
  const writes = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    return route.fulfill({
      json: {
        ok: true,
        version: "Test",
        api_version: 2,
        hostname: "Test",
        printer,
      },
    });
  });
  await page.goto("http://127.0.0.1:8079");
  await page.evaluate(
    (id) =>
      localStorage.setItem(
        "p700-queue-flight",
        JSON.stringify({ id, state: "committed" }),
      ),
    id,
  );
  await page.goto("http://127.0.0.1:8079/#queue");
  await page.reload();
  await page.waitForFunction(() =>
    document
      .getElementById("queue-warning")
      .textContent.includes("Batterien schwach"),
  );
  assert.match(
    await page.locator("#queue-warning").textContent(),
    /1\/4 Etiketten \(zeitlich geschätzt\)/,
  );
  await page.goto("http://127.0.0.1:8079/#device");
  await page.waitForSelector("#device-status:visible");
  assert.match(
    await page.locator("#device-status").textContent(),
    /Batterien schwach/,
  );
  assert.match(
    await page.locator("#job-list").textContent(),
    /Batterien schwach/,
  );
  assert.match(
    await page.locator("#usb-connection-text").textContent(),
    /Druckerfehler/,
  );
  // The device may forget job history after a restart. Keep the diagnosed cause.
  printer = { ...printer, error1: 0, jobs: [] };
  await page.goto("http://127.0.0.1:8079/#queue");
  await page.reload();
  await page.waitForFunction(() =>
    document
      .getElementById("queue-warning")
      .textContent.includes("Batterien schwach"),
  );
  await page.waitForFunction(
    () =>
      document.getElementById("usb-connection-text").textContent ===
      "USB verbunden",
  );
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `overflow at ${width}`,
    );
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    "Printer errors: device, queue, reload, resolved status, no reprint; 320/390/1440 px passed",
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
