// Render the composed SVG and inspect the local README at desktop/mobile widths.
// Gitea server-side rendering must additionally be checked after publication.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(__dirname, "..");
const md = require("markdown-it")({ html: true });
const markdown = fs.readFileSync(root + "/README.md", "utf8");
const html =
  '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="file://' +
  root +
  '/"><style>body{margin:0;background:#171b1a;color:#e6e9e5;font:15px/1.6 system-ui}article{max-width:1120px;margin:30px auto;padding:24px;border:1px solid #3e4640;border-radius:8px}img{max-width:100%;height:auto}a{color:#f09157}h1,h2{border-bottom:1px solid #394039;padding-bottom:8px}table{display:block;overflow-x:auto;border-collapse:collapse;max-width:100%;font-size:14px}td,th{border:1px solid #394039;padding:10px}td{vertical-align:top}table img{max-width:320px;width:100%}pre{overflow:auto;background:#0b0e0c;padding:16px}code{overflow-wrap:anywhere}p{overflow-wrap:anywhere}@media(max-width:600px){article{margin:0;padding:16px;border:0}body{font-size:14px}table img{max-width:100%}}</style></head><body><article>' +
  md.render(markdown) +
  "</article></body></html>";
fs.mkdirSync(root + "/test-results", { recursive: true });
fs.writeFileSync(root + "/test-results/readme.html", html);
(async () => {
  let browser;
  try {
    browser = await chromium.launch({
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
      headless: true,
      args: ["--no-sandbox"],
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 360 },
      deviceScaleFactor: 1,
    });
    await page.goto("file://" + root + "/docs/images/readme-header.svg");
    await page.screenshot({
      path: root + "/docs/images/readme-header.png",
      omitBackground: true,
    });

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto("file://" + root + "/test-results/readme.html");
      await page.waitForFunction(() =>
        [...document.images].every((i) => i.complete),
      );
      const broken = await page
        .locator("img")
        .evaluateAll((imgs) =>
          imgs.filter((i) => !i.naturalWidth).map((i) => i.src),
        );
      assert.deepEqual(broken, []);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `${root}/test-results/readme-${width}.png`,
        fullPage: true,
      });
    }
    console.log(
      "README: images and layout passed at 1280/390 px. Local Markdown renderer; live Gitea rendering pending.",
    );
  } finally {
    if (browser) await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
