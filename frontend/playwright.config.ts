import { defineConfig } from "@playwright/test";

// The app must already be running (python run.py). Point DALAL_URL at it.
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.DALAL_URL ?? "http://127.0.0.1:5173",
    viewport: { width: 1920, height: 1080 },
    channel: "chromium",
    launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] },
    trace: "retain-on-failure",
  },
});
