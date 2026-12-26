// Starts and stops the real app (python run.py) against a throwaway database and .env.
import { expect, type Page } from "@playwright/test";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export class App {
  url = "";
  private child: ChildProcess | null = null;
  readonly dir = mkdtempSync(path.join(tmpdir(), "dalal-e2e-"));

  constructor(private extra: Record<string, string> = {}) {
    writeFileSync(path.join(this.dir, ".env"), "DEEPSEEK_API_KEY=\n");
  }

  async start() {
    const env = {
      ...process.env,
      DALAL_DB_PATH: path.join(this.dir, "dalal.db"),
      DALAL_ENV_PATH: path.join(this.dir, ".env"),
      ...this.extra,
    };
    this.child = spawn("python", ["run.py", "--no-browser"], { cwd: ROOT, env, detached: process.platform !== "win32" });
    this.url = await new Promise<string>((resolve, reject) => {
      let log = "";
      const timer = setTimeout(() => reject(new Error(`run.py did not become ready:\n${log}`)), 240_000);
      const read = (chunk: Buffer) => {
        log += chunk.toString();
        const hit = log.match(/Ready at (http:\/\/127\.0\.0\.1:\d+)/);
        if (hit) {
          clearTimeout(timer);
          resolve(hit[1]);
        }
      };
      this.child!.stdout!.on("data", read);
      this.child!.stderr!.on("data", read);
    });
  }

  /** A second launch on the same data must point at the running copy and exit. */
  secondLaunch(): string {
    const env = { ...process.env, DALAL_DB_PATH: path.join(this.dir, "dalal.db"), DALAL_ENV_PATH: path.join(this.dir, ".env") };
    return execSync("python run.py --no-browser", { cwd: ROOT, env, timeout: 60_000 }).toString();
  }

  stop() {
    if (!this.child?.pid) return;
    try {
      if (process.platform === "win32") execSync(`taskkill /PID ${this.child.pid} /T /F`, { stdio: "ignore" });
      else process.kill(-this.child.pid, "SIGINT");
    } catch {
      /* already gone */
    }
    this.child = null;
  }
}

/** Every console error, page error, failed request and HTTP error seen by the page. */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (!why.includes("ERR_ABORTED")) problems.push(`failed ${r.url()} ${why}`);
  });
  return problems;
}

export async function state(page: Page) {
  return page.evaluate(async () => (await fetch("/api/state")).json());
}

export async function until(page: Page, check: (s: any) => boolean, timeout = 90_000) {
  await expect.poll(async () => check(await state(page)), { timeout, intervals: [250] }).toBe(true);
  return state(page);
}

/** Press "Next setup" and wait until a new slip or order exists. */
export async function nextSetup(page: Page) {
  const before = await state(page);
  const seen = Math.max(0, ...[...before.trades, ...before.recent].map((t: any) => t.id));
  await page.getByRole("button", { name: "Next setup" }).first().click();
  const after = await until(page, (s) => !s.replay.searching && [...s.trades, ...s.recent].some((t: any) => t.id > seen), 150_000);
  return [...after.trades, ...after.recent].filter((t: any) => t.id > seen).at(-1);
}

export async function step(page: Page) {
  const before = (await state(page)).replay.bar;
  await page.getByRole("button", { name: "Step" }).first().click();
  await until(page, (s) => s.replay.bar !== before);
}

export async function hold(page: Page, name: RegExp) {
  const button = page.getByRole("button", { name });
  await button.hover();
  await page.mouse.down();
  await page.waitForTimeout(1800);
  await page.mouse.up();
}

export async function passEntry(page: Page) {
  await page.context().route(/youtube\.com|instagram\.com/, (r) => r.fulfill({ body: "<title>stub</title>", contentType: "text/html" }));
  for (const name of ["Subscribe on YouTube", "Follow on Instagram"]) {
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name }).click();
    await (await popup).close();
    await page.waitForTimeout(500);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
  await page.getByRole("button", { name: "Enter the Ring" }).click();
  await expect(page.getByTestId("river")).toBeVisible();
}
