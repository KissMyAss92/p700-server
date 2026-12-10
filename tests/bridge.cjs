// Tests JS/native bridge contract in Chromium, not Android radio or Java callbacks.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const server = spawn("python3", ["tools/preview.py", "--port", "8073"], {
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
  await page.addInitScript(() => {
    window.bridgeTest = {
      jobs: [],
      uploads: {},
      exports: [],
      commits: 0,
      expired: false,
      printerConnected: false,
      available: true,
      connectError: "",
      scanMode: "networks",
      device: "esp-a",
      passwords: { "esp-a": "123456789", "esp-b": "second-password" },
      savedPasswords: {},
      loginCalls: 0,
      lastDevice: new URL(location.href).searchParams.has("remembered")
        ? "esp-a"
        : null,
      autoConnectError: new URL(location.href).searchParams.has("unreachable")
        ? "Letzter ESP nicht erreichbar"
        : "",
      autoConnectCalls: 0,
      manualConnectCalls: 0,
    };
    if (window.bridgeTest.lastDevice)
      window.bridgeTest.savedPasswords["esp-a"] = "123456789";
    window.P700Native = {
      request: (id, path, json) => {
        const { body, token } = JSON.parse(json),
          t = window.bridgeTest;
        (async () => {
          let r = { ok: true };
          if (path === "/native/connect-last") {
            t.autoConnectCalls++;
            await new Promise((resolve) => setTimeout(resolve, 150));
            if (t.autoConnectError) throw Error(t.autoConnectError);
            if (!t.lastDevice) r = { ok: true, connected: false };
            else {
              t.device = t.lastDevice;
              window.nativeConnection("Simulation");
            }
          } else if (path === "/native/connect") {
            t.manualConnectCalls++;
            await new Promise((resolve) => setTimeout(resolve, 150));
            if (t.connectError) throw Error(t.connectError);
            t.lastDevice = t.device;
            window.nativeConnection("Simulation");
          } else if (path === "/api/status") {
            if (!t.available) throw Error("ESP nicht erreichbar");
            r = {
              ok: true,
              version: "0.2.0",
              api_version: 2,
              hostname: "p700-test",
              printer: {
                connected: t.printerConnected,
                width: 12,
                jobs: t.jobs,
              },
            };
          } else if (path === "/native/forget-passwords") {
            t.savedPasswords = {};
          } else if (path === "/native/login-saved") {
            await new Promise((resolve) => setTimeout(resolve, 300));
            const saved = t.savedPasswords[t.device];
            if (!saved) r = { ok: true, saved: false };
            else if (saved !== t.passwords[t.device]) {
              delete t.savedPasswords[t.device];
              throw Error("Gerätepasswort falsch");
            } else r = { ok: true, token: "mock-ble-session", saved: true };
          } else if (path === "/api/login") {
            t.loginCalls++;
            await new Promise((resolve) => setTimeout(resolve, 350));
            if (body.password !== t.passwords[t.device])
              throw Error("Gerätepasswort falsch");
            if (body.remember_password)
              t.savedPasswords[t.device] = body.password;
            else delete t.savedPasswords[t.device];
            r = { ok: true, token: "mock-ble-session" };
            t.expired = false;
          } else if (path === "/native/export") t.exports.push(body);
          else if (t.expired)
            r = { ok: false, status: 401, error: "Sitzung abgelaufen" };
          else if (path === "/api/wifi/scan") {
            if (t.scanMode === "error")
              throw Error("WLAN-Suche momentan nicht möglich");
            r = body.start
              ? { state: "scanning" }
              : {
                  state: "complete",
                  networks:
                    t.scanMode === "empty"
                      ? []
                      : [
                          { ssid: "Mesh", rssi: -80 },
                          { ssid: "Mesh", rssi: -42 },
                          { ssid: "Gast", rssi: -60 },
                        ],
                };
          } else if (path === "/api/config")
            r = {
              ok: true,
              hostname: "p700-test",
              repository: "https://gitea.example.org/Niun/p700-server",
            };
          else if (path === "/api/update")
            r = {
              ok: true,
              installed_version: "0.2.0",
              api_version: 2,
              phase: "idle",
            };
          else if (path === "/api/jobs/prepare") {
            if (token !== "mock-ble-session") throw Error("missing session");
            t.uploads[body.id] = { ...body, bytesReceived: [] };
            r = { ok: true, id: body.id, state: "receiving" };
          } else if (path === "/native/raster") {
            const u = t.uploads[body.id];
            if (u.bytesReceived.length !== body.offset)
              throw Error("wrong native offset");
            u.bytesReceived.push(
              ...[...atob(body.base64)].map((x) => x.charCodeAt(0)),
            );
          } else if (path === "/api/jobs/commit") {
            const u = t.uploads[body.id],
              { crc32 } = await import("/layout.js");
            if (
              u.bytes !== u.bytesReceived.length ||
              u.crc32 !== crc32(u.bytesReceived)
            )
              throw Error("native payload mismatch");
            t.commits++;
            t.jobs.push({ id: body.id, state: "done", printed: 1, copies: 1 });
          }
          window.nativeReply(id, r);
        })().catch((e) =>
          window.nativeReply(id, { ok: false, error: e.message }),
        );
      },
    };
  });
  await page.goto("http://127.0.0.1:8073");
  await page.click("[data-view=device]");
  assert.ok(await page.locator("#connect-ble").isVisible());
  assert.ok(await page.locator("#local-update").isHidden());
  await page.waitForFunction(
    () => !document.querySelector("#connect-ble").disabled,
  );
  assert.ok(await page.locator("#login-dialog").isHidden());
  await page.click("#connect-ble");
  assert.ok(await page.locator("#connect-ble").isDisabled());
  assert.ok(await page.locator("#connection-progress .spinner").isVisible());
  await page.waitForFunction(
    () => document.querySelector("#login-dialog").open,
  );
  await page.fill("#password", "123456789");
  await page.click("#login-form button[type=submit]");
  assert.ok(await page.locator("#login-progress .spinner").isVisible());
  assert.ok(await page.locator("#login-submit").isDisabled());
  await page.evaluate(() =>
    document
      .querySelector("#login-form")
      .dispatchEvent(new Event("submit", { cancelable: true })),
  );
  await page.waitForFunction(
    () => !document.querySelector("#login-dialog").open,
  );
  assert.equal(await page.evaluate(() => bridgeTest.loginCalls), 1);
  assert.equal(
    await page.evaluate(() => bridgeTest.savedPasswords["esp-a"]),
    "123456789",
  );
  assert.ok(await page.locator("#connection-progress").isHidden());
  assert.equal(
    await page.locator("#connection-text").textContent(),
    "Bluetooth verbunden",
  );
  assert.match(
    await page.locator("#server-status").textContent(),
    /angemeldet/,
  );
  assert.match(
    await page.locator("#device-status").textContent(),
    /Kein P700 angeschlossen/,
  );
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB nicht verbunden",
  );
  assert.equal(await page.locator("#usb-connection.connected").count(), 0);
  await page.click("#scan-wifi");
  assert.ok(await page.locator("#scan-wifi").isDisabled());
  assert.match(
    await page.locator("#wifi-scan-state").textContent(),
    /sucht WLAN/,
  );
  await page.waitForFunction(() =>
    document
      .querySelector("#wifi-scan-state")
      .textContent.includes("2 WLAN-Netze"),
  );
  assert.deepEqual(
    await page.locator("#wifi-networks option").allTextContents(),
    ["Manuell eingeben", "Mesh · -42 dBm", "Gast · -60 dBm"],
  );
  await page.selectOption("#wifi-networks", "Mesh");
  assert.equal(await page.inputValue("#ssid"), "Mesh");
  await page.evaluate(() => {
    bridgeTest.scanMode = "empty";
  });
  await page.click("#scan-wifi");
  await page.waitForFunction(() =>
    document
      .querySelector("#wifi-scan-state")
      .textContent.includes("Keine sichtbaren"),
  );
  await page.evaluate(() => {
    bridgeTest.scanMode = "error";
  });
  await page.click("#scan-wifi");
  await page.waitForFunction(() =>
    document
      .querySelector("#wifi-scan-state")
      .textContent.includes("momentan nicht möglich"),
  );
  assert.ok(await page.locator("#scan-wifi").isEnabled());
  await page.click("[data-view=editor]");
  assert.ok(await page.locator("#print").isDisabled());
  assert.ok(await page.locator("#add-queue").isEnabled());
  await page.click("#add-queue");
  await page.click("[data-view=queue]");
  assert.ok(await page.locator("#queue-print").isDisabled());
  assert.equal(await page.evaluate(() => bridgeTest.commits), 0);
  await page.evaluate(() => {
    bridgeTest.printerConnected = true;
  });
  await page.click("[data-view=device]");
  await page.waitForFunction(() =>
    document
      .querySelector("#device-status")
      .textContent.includes("P700 verbunden"),
  );
  await page.click("[data-view=editor]");
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  assert.equal(
    await page.locator("#usb-connection-text").textContent(),
    "USB verbunden",
  );
  await page.click("#print");
  await page.waitForFunction(() =>
    document
      .querySelector("#message")
      .textContent.includes("Druck vom Gerät bestätigt"),
  );
  assert.equal(await page.evaluate(() => bridgeTest.commits), 1);
  await page.click("#export-label");
  await page.waitForFunction(() => bridgeTest.exports.length === 1);
  assert.equal(
    await page.evaluate(() => JSON.parse(bridgeTest.exports[0].text).schema),
    1,
  );
  // Remembered login is scoped to the selected ESP and never prefilled in JS.
  await page.click("[data-view=device]");
  await page.click("#connect-ble");
  await page.waitForFunction(
    () => !document.querySelector("#connect-ble").disabled,
  );
  assert.ok(await page.locator("#login-dialog").isHidden());
  assert.equal(await page.evaluate(() => bridgeTest.loginCalls), 1);
  await page.evaluate(() => {
    bridgeTest.device = "esp-b";
  });
  await page.click("#connect-ble");
  await page.waitForFunction(
    () => document.querySelector("#login-dialog").open,
  );
  assert.equal(await page.locator("#password").inputValue(), "");
  await page.fill("#password", "wrong-password");
  await page.click("#login-submit");
  await page.waitForFunction(() =>
    document.querySelector("#login-error").textContent.includes("falsch"),
  );
  assert.ok(await page.locator("#login-submit").isEnabled());
  assert.ok(await page.locator("#login-progress").isHidden());
  await page.fill("#password", "second-password");
  await page.click("#login-submit");
  await page.waitForFunction(
    () => !document.querySelector("#login-dialog").open,
  );
  assert.equal(
    await page.evaluate(() => Object.keys(bridgeTest.savedPasswords).length),
    2,
  );
  // Stale saved credentials fall back to manual entry and can be left unsaved.
  await page.evaluate(() => {
    bridgeTest.passwords["esp-b"] = "changed-password";
  });
  await page.click("#connect-ble");
  await page.waitForFunction(
    () => document.querySelector("#login-dialog").open,
  );
  assert.match(await page.locator("#login-error").innerText(), /falsch/);
  await page.fill("#password", "changed-password");
  await page.uncheck("#remember-password");
  await page.click("#login-submit");
  await page.waitForFunction(
    () => !document.querySelector("#login-dialog").open,
  );
  assert.equal(
    await page.evaluate(() => bridgeTest.savedPasswords["esp-b"]),
    undefined,
  );
  await page.click("#forget-passwords");
  await page.waitForFunction(
    () => Object.keys(bridgeTest.savedPasswords).length === 0,
  );
  await page.evaluate(() => {
    bridgeTest.expired = true;
  });
  await page.click("[data-view=device]");
  await page.waitForFunction(
    () => !document.querySelector("#login-button").hidden,
  );
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("p700-session")),
    null,
  );
  await page.evaluate(() => {
    bridgeTest.available = false;
    window.nativeConnection("Bluetooth-Verbindung getrennt");
  });
  assert.equal(
    await page.locator("#connection-text").textContent(),
    "Nicht verbunden",
  );
  assert.match(
    await page.locator("#device-status").textContent(),
    /Status erst nach Verbindung/,
  );
  await page.evaluate(() => {
    bridgeTest.connectError =
      "Kopplung abgebrochen. BOOT zwei Sekunden halten.";
  });
  await page.click("#connect-ble");
  await page.waitForFunction(() =>
    document
      .querySelector("#server-status")
      .textContent.includes("Kopplung abgebrochen"),
  );
  assert.ok(await page.locator("#connect-ble").isEnabled());
  assert.ok(await page.locator("#login-dialog").isHidden());
  // Format preferences, current draft and expanded cards survive a reload.
  await page.click("[data-view=editor]");
  await page.click("[data-format=standard]");
  await page.fill("#field-text", "Gespeicherter Standard");
  await page.locator('[data-layout-section="font"]').evaluate((e) => {
    e.open = true;
  });
  await page.uncheck("#field-autoFont");
  await page.fill("#field-fontSize", "4.2");
  await page.click("[data-format=wrap]");
  await page.fill("#field-text", "Gespeicherter Umlauf");
  await page.click("[data-format=standard]");
  assert.equal(
    await page.locator("#field-text").inputValue(),
    "Gespeicherter Standard",
  );
  assert.equal(await page.locator("#field-fontSize").inputValue(), "4.2");
  await page.reload();
  await page.waitForFunction(
    () =>
      document.querySelector("#field-text")?.value === "Gespeicherter Standard",
  );
  assert.ok(
    await page.locator('[data-layout-section="font"]').evaluate((e) => e.open),
  );
  assert.equal(await page.locator("#field-fontSize").inputValue(), "4.2");
  await page.click("[data-format=wrap]");
  assert.equal(
    await page.locator("#field-text").inputValue(),
    "Gespeicherter Umlauf",
  );
  await page.click(".reset-settings");
  await page.reload();
  await page.waitForSelector("#field-text");
  assert.equal(await page.inputValue("#field-text"), "Gespeicherter Umlauf");
  assert.ok(await page.isChecked("#field-autoFont"));
  assert.equal(await page.inputValue("#field-rotation"), "90");
  await page.click("[data-format=standard]");
  assert.equal(await page.inputValue("#field-fontSize"), "4.2");
  // Cold start connects to the last ESP and reuses its encrypted native login.
  await page.goto("http://127.0.0.1:8073/?remembered=1");
  await page.waitForFunction(
    () =>
      sessionStorage.getItem("p700-session") === "mock-ble-session" &&
      !document.querySelector("#connect-ble").disabled,
  );
  assert.ok(await page.locator("#login-dialog").isHidden());
  assert.equal(await page.evaluate(() => bridgeTest.manualConnectCalls), 0);
  assert.equal(await page.evaluate(() => bridgeTest.autoConnectCalls), 1);
  await page.evaluate(() => {
    window.nativeResume();
    window.nativeResume();
  });
  assert.equal(await page.evaluate(() => bridgeTest.autoConnectCalls), 1);
  // Returning to the app after a disconnect makes one bounded retry.
  await page.evaluate(() => {
    window.nativeConnection("Simulation");
    window.nativeResume();
    window.nativeResume();
  });
  await page.waitForFunction(
    () =>
      bridgeTest.autoConnectCalls === 2 &&
      !document.querySelector("#connect-ble").disabled,
  );
  assert.ok(await page.locator("#login-dialog").isHidden());
  await page.goto("http://127.0.0.1:8073/?remembered=1&unreachable=1");
  await page.waitForFunction(() =>
    document
      .querySelector("#server-status")
      .textContent.includes("nicht erreichbar"),
  );
  assert.ok(await page.locator("#connection-progress").isHidden());
  assert.ok(await page.locator("#login-dialog").isHidden());
  assert.equal(await page.evaluate(() => bridgeTest.autoConnectCalls), 1);
  await page.click("[data-view=device]");
  await page.click("#connect-ble");
  await page.waitForFunction(
    () =>
      !document.querySelector("#connect-ble").disabled &&
      !!sessionStorage.getItem("p700-session"),
  );
  assert.equal(await page.evaluate(() => bridgeTest.manualConnectCalls), 1);
  await page.evaluate(() => {
    bridgeTest.printerConnected = true;
  });
  await page.click("#logout-button");
  await page.click("[data-view=editor]");
  await page.click("[data-format=standard]");
  await page.waitForFunction(() => !document.querySelector("#print").disabled);
  const beforeResume = await page.evaluate(() => bridgeTest.commits);
  await page.click("#print");
  await page.waitForSelector("#login-dialog[open]");
  await page.fill("#password", "123456789");
  await page.click("#login-submit");
  await page.waitForFunction((n) => bridgeTest.commits === n + 1, beforeResume);
  assert.deepEqual(errors, []);
  console.log(
    "Native bridge simulation passed: ESP connection without USB printer, offline collection, pairing feedback, login progress/duplicate guard, per-device saved login, stale credentials, forgetting, persisted format layouts, disconnect, login, base64/offset/CRC transfer, commit, export, expired session. No actual BLE/Android test.",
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
