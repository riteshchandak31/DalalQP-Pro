import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { App, hold, nextSetup, passEntry, state, step, until, watch } from "./app";

test.describe.configure({ mode: "serial" });

const app = new App();
let page: Page;
let problems: string[];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  await app.start();
  page = await browser.newPage();
  problems = watch(page);
  await page.goto(app.url);
});
test.afterAll(async () => {
  app.stop();
});
test.afterEach(() => {
  expect(problems, "console errors or failed requests").toEqual([]);
});

test("opening, support counter and tour", async () => {
  await expect(page.getByTestId("opening")).toBeVisible();
  await page.getByRole("button", { name: "Skip opening" }).click();
  await expect(page.getByRole("heading", { name: "Members’ Entry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enter the Ring" })).toBeDisabled();
  await passEntry(page);
  const tour = page.getByRole("dialog", { name: "Guided tour" });
  await expect(tour).toContainText("Step 1 of 6");
  await tour.getByRole("button", { name: "Next" }).click();
  await tour.getByRole("button", { name: "Back" }).click();
  for (let i = 0; i < 5; i++) await tour.getByRole("button", { name: "Next" }).click();
  await expect(tour).toContainText("Step 6 of 6");
  await tour.getByRole("button", { name: "Done" }).click();
  await expect(tour).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("river")).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Members’ Entry" })).toBeHidden();
});

test("a second launch does not start a second copy", async () => {
  expect(app.secondLaunch()).toContain(`Already running at ${app.url}`);
});

test("replay moves the river; open a gainer and a loser", async () => {
  await until(page, (s) => !s.booting && s.lists.gainers.length > 0);
  const first = (await state(page)).replay.sessions[0];
  await page.getByLabel("Replay date").selectOption(first);
  await until(page, (s) => s.replay.date === first);
  await expect(page.getByTestId("plate-gainer").first()).toBeVisible();
  await step(page);
  for (const speed of ["1x", "10x", "60x", "300x"]) {
    await page.getByRole("button", { name: speed, exact: true }).click();
    await expect(page.getByRole("button", { name: speed, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  const bar = (await state(page)).replay.bar;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await until(page, (s) => s.replay.bar >= bar + 3);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await until(page, (s) => !s.replay.playing);

  await page.getByTestId("plate-gainer").first().hover();
  await expect(page.getByTestId("detail-slip")).toBeVisible();
  for (const kind of ["plate-gainer", "plate-loser"]) {
    const plate = page.getByTestId(kind).first();
    await expect(plate).toBeVisible();
    const symbol = await plate.getAttribute("data-symbol");
    await plate.click();
    await expect(page.getByRole("heading", { name: symbol!, exact: true })).toBeVisible();
    await expect(page.getByTestId("price-chart").locator("canvas").first()).toBeVisible();
    await page.getByRole("link", { name: "The Ring" }).click();
    await expect(page.getByTestId("river")).toBeVisible();
  }
});

test("approve one slip, tear one up, let one expire", async () => {
  const sessions = (await state(page)).replay.sessions;
  await page.getByLabel("Replay date").selectOption(sessions[1]);
  await until(page, (s) => s.replay.date === sessions[1]);
  await page.getByRole("button", { name: "300x", exact: true }).click();

  const first = await nextSetup(page);
  expect(first.state).toBe("PENDING");
  const slip = page.locator('[data-testid="slip"][data-state="PENDING"]').first();
  await expect(slip).toBeVisible();
  await slip.getByRole("button", { name: "Approve" }).click();
  await until(page, (s) => [...s.trades, ...s.recent].some((t: any) => t.id === first.id && t.state !== "PENDING"));

  const second = await nextSetup(page);
  await page.getByRole("article", { name: `Trade slip ${second.symbol}` }).first().getByRole("button", { name: "Tear up" }).click();
  await until(page, (s) => s.recent.some((t: any) => t.id === second.id && t.state === "TORN"));

  const third = await nextSetup(page);
  expect(third.state).toBe("PENDING");
  await expect(page.getByTestId("countdown").first()).toContainText("Expires in");
  for (let i = 0; i < 14; i++) {
    const s = await state(page);
    if (!s.trades.some((t: any) => t.id === third.id)) break;
    await step(page);
  }
  await until(page, (s) => s.recent.some((t: any) => t.id === third.id && t.state === "EXPIRED"));
});

test("automation places a trade, and the Closing Bell closes an open position", async () => {
  await page.getByRole("button", { name: /Manual/ }).click();
  const dialog = page.getByRole("dialog", { name: "Automation" });
  await expect(dialog).toContainText("75 or more");
  await dialog.getByRole("button", { name: "Switch on" }).click();
  await until(page, (s) => s.auto);
  await expect(page.getByRole("button", { name: /AUTO/ })).toBeVisible();

  let auto: any = null;
  for (let i = 0; i < 6 && !auto; i++) {
    const made = await nextSetup(page);
    if (made.mode === "AUTO" && made.state !== "REJECTED") auto = made;
  }
  expect(auto, "automation placed an order without a click").toBeTruthy();

  // carry on until a position is open
  for (let i = 0; i < 400; i++) {
    const s = await state(page);
    if (s.trades.some((t: any) => t.state === "OPEN")) break;
    const waiting = s.trades.find((t: any) => t.state === "PENDING");
    if (waiting) await page.locator('[data-testid="slip"][data-state="PENDING"]').first().getByRole("button", { name: "Approve" }).click();
    if (s.trades.some((t: any) => t.state === "WORKING")) await step(page);
    else await nextSetup(page);
  }
  await until(page, (s) => s.trades.some((t: any) => t.state === "OPEN"));
  const open = (await state(page)).trades.find((t: any) => t.state === "OPEN");

  // a short press must do nothing
  await page.getByRole("button", { name: /ring the Closing Bell/ }).click();
  expect((await state(page)).kill.on).toBe(false);
  await hold(page, /ring the Closing Bell/);
  const after = await until(page, (s) => s.kill.on && s.trades.length === 0);
  expect(after.auto).toBe(false);
  expect(after.recent.find((t: any) => t.id === open.id)).toMatchObject({ state: "CLOSED", reason: "kill switch" });
  await expect(page.getByRole("alert")).toContainText("The Closing Bell has rung");
});

test("reload and server restart restore everything", async () => {
  const before = await page.evaluate(async () => (await fetch("/api/khata")).json());
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("The Closing Bell has rung");
  app.stop();
  await page.goto("about:blank");
  await app.start();
  await page.goto(app.url);
  await until(page, (s) => !s.booting);
  const restored = await state(page);
  expect(restored.kill.on).toBe(true);
  expect(restored.auto).toBe(false);
  expect(restored.destination).toBe("PAPER");
  const after = await page.evaluate(async () => (await fetch("/api/khata")).json());
  expect(after.history.length).toBe(before.history.length);
  expect(after.stats.net).toBe(before.stats.net);
  await hold(page, /release the kill switch/);
  await until(page, (s) => !s.kill.on);

  // and an open position survives a restart too
  for (let i = 0; i < 400; i++) {
    const s = await state(page);
    if (s.trades.some((t: any) => t.state === "OPEN")) break;
    if (s.trades.some((t: any) => t.state === "PENDING")) await page.locator('[data-testid="slip"][data-state="PENDING"]').first().getByRole("button", { name: "Approve" }).click();
    else if (s.trades.some((t: any) => t.state === "WORKING")) await step(page);
    else await nextSetup(page);
  }
  const open = (await state(page)).trades.find((t: any) => t.state === "OPEN");
  expect(open).toBeTruthy();
  app.stop();
  await page.goto("about:blank");
  await app.start();
  await page.goto(app.url);
  await until(page, (s) => !s.booting);
  expect((await state(page)).trades.find((t: any) => t.id === open.id)).toMatchObject({
    state: "OPEN", open_qty: open.open_qty, live_stop: open.live_stop, symbol: open.symbol,
  });
});

test("Chart Room: layers, rule book and stock picker", async () => {
  await page.getByRole("link", { name: "Chart Room" }).click();
  await expect(page.getByTestId("price-chart")).toBeVisible();
  const layers = page.getByRole("group", { name: "Chart layers" }).getByRole("button");
  await expect(layers).toHaveCount(9);
  for (const button of await layers.all()) {
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  await page.getByRole("button", { name: "Why no trade?" }).click();
  await expect(page.getByTestId("why")).toBeVisible();
  await page.getByRole("button", { name: "All rules" }).click();
  await expect(page.getByRole("complementary", { name: "Rule checklist" }).locator("li")).toHaveCount(12);
  const picker = page.getByLabel("Stock", { exact: true });
  await picker.selectOption("RELIANCE");
  await expect(page.getByRole("heading", { name: "RELIANCE" })).toBeVisible();
});

test("Slips and Khata", async () => {
  await page.getByRole("link", { name: /Slips/ }).click();
  await expect(page.getByRole("heading", { name: "Trade Slips" })).toBeVisible();
  await page.locator('[data-testid="slip"][data-state="OPEN"]').getByRole("button", { name: "Close" }).click();
  await until(page, (s) => !s.trades.some((t: any) => t.state === "OPEN"));
  await page.getByRole("link", { name: "Khata" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Net result");
  await page.getByRole("button", { name: "I have read my net results" }).click();
  await expect(page.getByText("Net results viewed")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const csv = readFileSync((await (await download).path())!, "utf-8");
  expect(csv.split("\n")[0]).toContain("symbol");
  expect(csv.split("\n").length).toBeGreaterThan(3);
  await page.getByRole("button", { name: "Replay" }).first().click();
  const modal = page.getByRole("dialog", { name: "Trade replay" });
  await expect(modal.getByTestId("price-chart")).toBeVisible();
  await modal.getByRole("button", { name: "Pause" }).click();
  await modal.getByRole("button", { name: "Play" }).click();
  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toBeHidden();
});

test("Record Room runs a real backtest and can be stopped", async () => {
  await page.getByRole("link", { name: "Records" }).click();
  await page.getByRole("button", { name: "Run backtest" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("backtest-result")).toContainText("stopped early", { timeout: 120_000 });
  await page.getByRole("button", { name: "Run backtest" }).click();
  await expect(page.getByTestId("backtest-result")).toContainText("19 sessions", { timeout: 170_000 });
  await expect(page.getByTestId("backtest-result")).not.toContainText("stopped early");
  await expect(page.getByTestId("backtest-result")).toContainText("Fewer than 100");
  await expect(page.getByTestId("backtest-result")).toContainText(/OUT-OF-SAMPLE|IN-SAMPLE/);
});

test("Trunk Call: no AI key, wrong keys, locks", async () => {
  await page.getByRole("link", { name: "Trunk Call" }).click();
  const deepseek = page.locator("form").filter({ hasText: "DeepSeek second opinion" });
  const angel = page.locator("form").filter({ hasText: "Angel One SmartAPI" });
  await deepseek.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByTestId("result-deepseek")).toContainText("No DeepSeek key");
  await deepseek.getByLabel("API key").fill("sk-wrong-key-for-testing-ABCD");
  await deepseek.getByRole("button", { name: "Save" }).click();
  await expect(deepseek).toContainText("••••ABCD");
  await expect(deepseek.getByLabel("API key")).toHaveValue("");
  await deepseek.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByTestId("result-deepseek")).toContainText("Failed", { timeout: 40_000 });
  expect(readFileSync(path.join(app.dir, ".env"), "utf-8")).toContain("DEEPSEEK_API_KEY=sk-wrong-key-for-testing-ABCD");
  await deepseek.getByRole("button", { name: "Remove key" }).click();
  await expect(deepseek).toContainText("not set");

  await angel.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByTestId("result-angel")).toContainText("first");
  await angel.getByLabel("API key").fill("wrongkey123");
  await angel.getByLabel("Client code").fill("Z0000000");
  await angel.getByLabel("PIN").fill("0000");
  await angel.getByLabel("TOTP secret").fill("JBSWY3DPEHPK3PXP");
  await angel.getByRole("button", { name: "Save" }).click();
  await expect(angel).toContainText("saved");
  await angel.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByTestId("result-angel")).toContainText("✗", { timeout: 60_000 });
  await angel.getByRole("button", { name: "Remove keys" }).click();
  await expect(angel).toContainText("not set");

  await page.getByRole("checkbox").click();
  await expect(page.getByRole("checkbox")).toBeChecked();
  await expect(page.getByTestId("lock-ip")).toContainText("Open");
  await page.getByLabel("Type I UNDERSTAND THE RISK").fill("I UNDERSTAND THE RISK");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("lock-phrase")).toContainText("Open");
  await expect(page.getByTestId("lock-env")).toContainText("Closed");
  await expect(page.getByRole("button", { name: "BROKER (real money)" })).toBeDisabled();
  await page.getByRole("button", { name: "PAPER", exact: true }).click();
  await expect(page.getByTestId("destination")).toHaveText("PAPER");
  await page.getByRole("checkbox").click();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
});

test("Settings: every control, including an empty scan", async () => {
  await page.getByRole("link", { name: "Settings" }).click();
  await until(page, (s) => s.universes.NIFTY500.ready, 170_000);
  for (const name of [/Nifty 100/, /Nifty 500/, /Nifty 50$/]) {
    const button = page.getByRole("group", { name: "Universe" }).getByRole("button", { name });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  }
  for (const [group, names] of [["Quality", ["High", "Low", "Auto"]], ["Sound", ["On", "Off"]], ["Motion", ["Reduced", "Full"]]] as const) {
    for (const name of names) {
      const button = page.getByRole("group", { name: group }).getByRole("button", { name });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
    }
  }
  await page.getByRole("slider").fill("0.3");
  await page.getByRole("button", { name: "Delayed (today)" }).click();
  await until(page, (s) => s.badge === "DELAYED" && s.river.length > 0, 120_000);
  await expect(page.getByText("DELAYED", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Replay (30+ days old)" }).click();
  await until(page, (s) => s.badge === "REPLAY");

  const turnover = page.getByLabel("Minimum turnover ₹ crore");
  await turnover.fill("100000000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await until(page, (s) => s.lists.gainers.length === 0 && s.lists.losers.length === 0);
  await page.getByRole("link", { name: "The Ring" }).click();
  await expect(page.getByText("No stock qualifies yet")).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Minimum turnover ₹ crore").fill("7");
  await page.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("button", { name: "Restore defaults" }).click();
  await until(page, (s) => s.lists.gainers.length + s.lists.losers.length > 0);

  await page.getByRole("button", { name: /Automation: off/ }).click();
  await page.getByRole("dialog", { name: "Automation" }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await page.getByRole("dialog", { name: "Keyboard shortcuts" }).getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Replay the opening" }).click();
  await expect(page.getByTestId("opening")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("opening")).toBeHidden();
  await page.getByRole("button", { name: "Take the tour" }).click();
  await page.getByRole("dialog", { name: "Guided tour" }).getByRole("button", { name: "Skip tour" }).click();
});

test("top bar, desk, command palette and keyboard shortcuts", async () => {
  await page.getByRole("link", { name: "The Ring" }).click();
  await page.getByRole("button", { name: "Turn sound on" }).click();
  await page.getByRole("button", { name: "Turn sound off" }).click();
  const recording = page.getByRole("button", { name: "Recording mode" });
  await recording.click();
  await expect(page.locator("html")).toHaveClass(/recording/);
  await recording.click();
  for (const name of ["Price Feed", "Stock Picker", "News Reader", "Chart Marker", "Setup Hunter", "Second Opinion", "Risk Guard", "Order Desk"]) {
    await page.locator('[data-tour="desk"]').getByRole("button", { name: new RegExp(name) }).click();
    const drawer = page.getByRole("dialog", { name, exact: true });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toBeHidden();
  }
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByPlaceholder("Type a command").fill("Khata");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /The Khata/ })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");

  for (const [key, heading] of [["3", "Trade Slips"], ["5", "The Record Room"], ["6", "The Trunk Call"], ["7", "Settings"]] as const) {
    await page.locator("body").press(key);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  await page.locator("body").press("1");
  await expect(page.getByTestId("river")).toBeVisible();
  await page.locator("body").press("2");
  await expect(page.getByTestId("price-chart")).toBeVisible();
  await page.locator("body").press("1");
  await page.locator("body").press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("body").press("r");
  await expect(page.locator("html")).toHaveClass(/recording/);
  await page.locator("body").press("r");
  await page.locator("body").press("m");
  await page.locator("body").press("m");
  await page.locator("body").press("t");
  await page.getByRole("dialog", { name: "Guided tour" }).getByRole("button", { name: "Skip tour" }).click();
  const bar = (await state(page)).replay.bar;
  await page.locator("body").press("ArrowRight");
  await until(page, (s) => s.replay.bar !== bar);
  await page.locator("body").press("Space");
  await until(page, (s) => s.replay.playing);
  await page.locator("body").press("Space");
  await until(page, (s) => !s.replay.playing);
  await page.locator("body").press("j");
  await until(page, (s) => !s.replay.searching, 150_000);
  await expect(page.getByRole("link", { name: "YouTube" })).toHaveAttribute("href", /youtube\.com\/@sumedhhkumar/);
  await expect(page.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", /instagram\.com\/sumedhhkumar\.ai/);
});

test("Strategy Market: demo strategy trades often, shows profit and loss, stays out of results", async () => {
  const before = await page.evaluate(async () => (await fetch("/api/khata")).json());
  await page.locator("body").press("8");
  await expect(page.getByRole("heading", { name: "Strategy Market" })).toBeVisible();
  const demo = page.getByTestId("strategy-momentum");
  await demo.getByRole("button", { name: "Test on last 5 sessions" }).click();
  await expect(page.getByTestId("result-momentum")).toContainText("Profit / loss", { timeout: 170_000 });
  await demo.getByRole("button", { name: "Use this strategy" }).click();
  await expect(page.getByRole("link", { name: "DEMO STRATEGY · not counted" })).toBeVisible();

  const day = (await state(page)).replay.sessions[2];
  await page.getByLabel("Replay date").selectOption(day);
  await until(page, (s) => s.replay.date === day);
  await page.getByRole("button", { name: /Manual/ }).click();
  await page.getByRole("dialog", { name: "Automation" }).getByRole("button", { name: "Switch on" }).click();
  await until(page, (s) => s.auto);
  for (let i = 0; i < 25; i++) await step(page);
  const s = await state(page);
  const demos = [...s.trades, ...s.recent].filter((t: any) => t.demo);
  expect(demos.length).toBeGreaterThanOrEqual(3);
  expect(demos[0].news.source).toMatch(/DEMO|YAHOO/);

  const after = await page.evaluate(async () => (await fetch("/api/khata")).json());
  expect(after.stats.net).toBe(before.stats.net);
  expect(after.paper_closed).toBe(before.paper_closed);
  await page.locator("body").press("8");
  await expect(demo.locator("table.book tbody tr").first()).toBeVisible();
  await page.getByTestId("strategy-sweep").getByRole("button", { name: "Use this strategy" }).click();
  await until(page, (s) => s.strategy === "sweep" && !s.auto);
});

test("no internet and no cache: a clearly labelled synthetic market", async ({ browser }) => {
  test.setTimeout(300_000);
  const offline = new App({ DALAL_OFFLINE: "1", DALAL_CACHE_DIR: path.join(app.dir, "empty-cache") });
  await offline.start();
  try {
    const other = await browser.newPage();
    const seen = watch(other);
    await other.goto(offline.url);
    await other.getByRole("button", { name: "Skip opening" }).click();
    // offline, so the links cannot open: nobody is locked out
    await other.context().setOffline(true);
    for (const name of ["Subscribe on YouTube", "Follow on Instagram"]) {
      await other.getByRole("button", { name }).click();
      await other.getByRole("button", { name: "I already follow" }).click();
    }
    await other.context().setOffline(false);
    await other.getByRole("button", { name: "Enter the Ring" }).click();
    await expect(other.getByRole("alert").filter({ hasText: "SYNTHETIC: NOT REAL PRICES" })).toBeVisible();
    await expect(other.getByText("SYNTHETIC", { exact: true })).toBeVisible();
    expect(seen).toEqual([]);
    await other.close();
  } finally {
    offline.stop();
  }
});
