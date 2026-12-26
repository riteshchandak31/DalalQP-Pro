import { chromium } from "@playwright/test";
const OUT = process.argv[2], URL = process.argv[3] ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
const problems = [];
page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(`${m.type()}: ${m.text().slice(0, 300)}`));
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
page.on("requestfailed", (r) => problems.push("failed " + r.url() + " " + r.failure()?.errorText));
ctx.on("page", async (p) => { if (p !== page) { await p.close(); await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event("focus"))); } });
await ctx.route(/youtube\.com|instagram\.com/, (r) => r.fulfill({ body: "<title>stub</title>", contentType: "text/html" }));
await page.goto(URL);
await page.waitForTimeout(2300);
await page.screenshot({ path: `${OUT}/a-opening.png` });
await page.waitForTimeout(1600);
await page.screenshot({ path: `${OUT}/b-hall.png` });
await page.waitForTimeout(3500);
await page.screenshot({ path: `${OUT}/b-support.png` });
const enter = page.getByRole("button", { name: "Enter the Ring" });
if (await enter.waitFor({ timeout: 15000 }).then(() => 1, () => 0)) {
  for (const n of ["Subscribe on YouTube", "Follow on Instagram"]) { await page.getByRole("button", { name: n }).click(); await page.waitForTimeout(900); await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await page.waitForTimeout(400); }
  await page.screenshot({ path: `${OUT}/c-stamped.png` });
  await enter.click();
  await page.getByTestId("river").waitFor();
}
await page.waitForTimeout(5000);
await page.screenshot({ path: `${OUT}/d-ring.png` });
console.log("fps", await page.evaluate(() => window.__riverFps), await page.evaluate(() => { const c = document.createElement("canvas").getContext("webgl2"); const d = c.getExtension("WEBGL_debug_renderer_info"); return c.getParameter(d.UNMASKED_RENDERER_WEBGL); }));
console.log([...new Set(problems)].join("\n") || "no problems");
await browser.close();
