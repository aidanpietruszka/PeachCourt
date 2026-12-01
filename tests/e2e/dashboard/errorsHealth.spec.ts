import { expect, test } from "@playwright/test";
import { clientErrors, resetData, seedLiveDocument, seedUserProfile } from "../support";
import { createAuthUser, seedTeamAccountsForDashboard } from "./support";

test("errors and health filters update client error cards, tables, and system health", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("errors-admin@test.com", "password123");
  const player = await createAuthUser("errors-player@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(player, { firstName: "Player", onboardingDone: true });

  const now = new Date("2026-11-30T19:00:00Z");
  const at = (offsetMs: number) => new Date(now.getTime() + offsetMs);
  const hour = 3_600_000;
  const day = 86_400_000;

  await seedLiveDocument("events/open", { eventName: "app_opened", uid: player, timestamp: at(-day), platform: "ios", displayMode: "standalone" });
  await seedLiveDocument("events/overlap", { eventName: "game_overlap_blocked", uid: player, courtId: "c1", action: "join", timestamp: at(-2 * hour) });
  await seedLiveDocument("events/wrong", { eventName: "confirm_no", uid: player, courtId: "c1", timestamp: at(-3 * hour) });
  await seedLiveDocument("events/team-overlap", { eventName: "game_overlap_blocked", uid: admin, courtId: "c1", action: "post", timestamp: at(-hour) });

  await seedLiveDocument("clientErrors/recent", {
    type: "listener_failed",
    screen: "/courts",
    device: "iPhone",
    browser: "Home Screen",
    appVersion: "1.0.0",
    code: "courts",
    message: "",
    uid: player,
    createdAt: at(-14 * 60_000),
  });
  await seedLiveDocument("clientErrors/older-week", {
    type: "sign_in_failed",
    screen: "/login",
    device: "Android",
    browser: "Chrome",
    appVersion: "1.0.0",
    code: "auth/wrong-password",
    message: "Invalid login",
    uid: null,
    createdAt: at(-3 * day),
  });
  for (const [key, days] of [["older", 14], ["previous", 31]] as const) {
    await seedLiveDocument(`clientErrors/${key}`, {
      type: "unexpected", screen: "/settings", device: "Android", browser: "Chrome",
      appVersion: "1.0.0", code: key, uid: player, createdAt: at(-days * day),
    });
  }
  await seedLiveDocument("clientErrors/team-error", {
    type: "unexpected",
    screen: "/courts",
    device: "Mac",
    browser: "Chrome",
    appVersion: "1.0.0",
    code: "admin-error",
    message: "Admin error",
    uid: admin,
    createdAt: at(-hour),
  });

  await seedLiveDocument("systemErrors/push", {
    functionName: "sendAlertPush",
    kind: "push_failed",
    code: "messaging/invalid-registration-token",
    tokenRemoved: true,
    createdAt: at(-2 * hour),
  });
  await seedLiveDocument("systemErrors/fn", {
    functionName: "onMatchCreated",
    kind: "function_error",
    code: "unavailable",
    tokenRemoved: false,
    createdAt: at(-3 * hour),
  });
  const healthExtras = [
    ["systemErrors/fn-extra", { functionName: "onMatchDeleted", kind: "function_error", code: "unavailable", tokenRemoved: false, createdAt: at(-hour) }],
    ...[1, 2].map((n) => [`systemErrors/push-extra-${n}`, { functionName: "sendAlertPush", kind: "push_failed", code: "unavailable", tokenRemoved: false, createdAt: at(-hour) }] as const),
    ...[1, 2, 3].map((n) => [`events/wrong-extra-${n}`, { eventName: "confirm_no", uid: player, courtId: "c1", timestamp: at(-hour) }] as const),
  ] as const;
  await Promise.all(healthExtras.map(([path, fields]) => seedLiveDocument(path, fields)));
  await seedLiveDocument("systemHealth/deleteExpiredChatsCron", {
    lastRunAt: at(-2 * 60_000),
    status: "ok",
    error: null,
  });
  await seedLiveDocument("systemHealth/gameRemindersCron", {
    lastRunAt: at(-4 * 60_000),
    status: "error",
    error: "quota exceeded",
  });

  await page.clock.setFixedTime(now);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("errors-admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Errors & health", exact: true }).click();

  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Errors (7 days)").locator("..").locator("strong")).toHaveText("2");
  await expect(page.getByText("+2 vs previous 7 days")).toBeVisible();
  await expect(page.getByText("Most common", { exact: true }).locator("..").locator("strong")).toHaveText("Live data couldn't load");
  await expect(page.getByText("1 error · mostly Courts")).toBeVisible();
  await expect(page.getByText("Last error", { exact: true }).locator("..").locator("strong")).toHaveText("14 minutes ago");
  const chart = page.getByRole("heading", { name: "Errors per day" }).locator("..");
  await expect(chart.getByRole("listitem")).toHaveCount(7);
  await expect(chart.locator('[title="2026-11-30: 1"]')).toBeVisible();
  await expect(chart.locator('[title="2026-11-29: 0"]')).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Firebase billing console" })).toHaveAttribute("href", "https://console.firebase.google.com/project/peachcourt-c1b2c/usage");
  await expect(page.getByRole("link", { name: "Open Firebase Firestore usage console" })).toHaveAttribute("href", "https://console.firebase.google.com/project/peachcourt-c1b2c/firestore/usage");
  await expect(page.getByText("Players affected").locator("..").locator("strong")).toHaveText("1");
  await expect(page.getByText("of 1 weekly active players")).toBeVisible();
  const rows = (name: string) => page.getByRole("table", { name, exact: true }).locator("tbody tr");
  const expectRows = async (name: string, expected: string[][]) => {
    await expect(rows(name)).toHaveCount(expected.length);
    for (const [index, cells] of expected.entries()) {
      await expect(rows(name).nth(index).getByRole("cell")).toHaveText(cells);
    }
  };
  await expect(page.getByText("iPhone · Home Screen app", { exact: true }).first()).toBeVisible();
  await expectRows("By type", [
    ["Live data couldn't load", "1", "1", "14 minutes ago"],
    ["Sign-in failed", "1", "0", "3 days ago"],
  ]);
  await expectRows("By screen and device", [
    ["Courts", "1", "0", "0", "1"],
    ["Log in", "0", "0", "1", "1"],
  ]);
  await expectRows("Latest errors", [
    ["11/30/26, 1:46 PM", "Live data couldn't load", "Courts", "iPhone · Home Screen app", "courts", "P01"],
    ["11/27/26, 2:00 PM", "Sign-in failed", "Log in", "Android · Chrome", "auth/wrong-password: Invalid login", "—"],
  ]);
  const healthValue = (label: string) => page.getByText(label, { exact: true }).locator("..").locator("dd");
  await expect(healthValue("Function errors")).toHaveText("2");
  await expect(healthValue("Push alerts failed")).toHaveText("1 expired tokens removed 3");
  await expect(healthValue("Games blocked for overlap")).toHaveText("1");
  await expect(healthValue("Auto check-ins undone ('Wrong court')")).toHaveText("4");
  await expectRows("Scheduled jobs", [
    ["Delete expired chats", "Every 15 min", "2 minutes ago", "OK"],
    ["Send game reminders", "Every 15 min", "4 minutes ago", "Error"],
  ]);
  await expect(page.getByText("$5 cutoff set")).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);

  await page.getByRole("button", { name: "24 hours" }).click();
  await expect(page.getByText("Errors (24 hours)").locator("..").locator("strong")).toHaveText("1");
  await expect(page.getByRole("table", { name: "Latest errors" })).not.toContainText("auth/wrong-password");

  await page.getByRole("button", { name: "30 days" }).click();
  await expect(page.getByText("+2 vs previous 30 days")).toBeVisible();
  await expect(page.getByText("Errors (30 days)").locator("..").locator("strong")).toHaveText("3");
});

test("errors and health renders the empty state and refreshes errors and jobs when visible", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("errors-empty@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("errors-empty@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Errors & health", exact: true }).click();

  await expect(page.getByText("No client errors in the last 7 days.")).toBeVisible();
  await expect(page.getByText("Errors (7 days)").locator("..").locator("strong")).toHaveText("0");
  await expect(page.getByText("0 vs previous 7 days")).toBeVisible();
  await expect(page.getByText("Players affected").locator("..").locator("strong")).toHaveText("0");
  await expect(page.getByText("of 0 weekly active players")).toBeVisible();
  await expect(page.getByText("Most common", { exact: true }).locator("..").locator("strong")).toHaveText("None");
  await expect(page.getByText("Last error", { exact: true }).locator("..").locator("strong")).toHaveText("—");
  await expect(page.getByRole("table", { name: "Latest errors" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "By type" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "By screen and device" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Errors per day" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Last 24 hours" })).toBeVisible();
  const emptyHealthValue = (label: string) => page.getByText(label, { exact: true }).locator("..").locator("dd");
  await expect(emptyHealthValue("Function errors")).toHaveText("0");
  await expect(emptyHealthValue("Push alerts failed")).toHaveText("0 expired tokens removed 0");
  await expect(emptyHealthValue("Games blocked for overlap")).toHaveText("0");
  await expect(emptyHealthValue("Auto check-ins undone ('Wrong court')")).toHaveText("0");
  const jobs = page.getByRole("table", { name: "Scheduled jobs" }).locator("tbody tr");
  await expect(jobs.nth(0).getByRole("cell")).toHaveText(["Delete expired chats", "Every 15 min", "—", "No runs yet"]);
  await expect(jobs.nth(1).getByRole("cell")).toHaveText(["Send game reminders", "Every 15 min", "—", "No runs yet"]);
  await seedLiveDocument("clientErrors/new", {
    type: "sign_in_failed", screen: "/login", device: "Android", browser: "Chrome",
    appVersion: "1.0.0", code: "auth/network-request-failed", uid: null, createdAt: new Date(),
  });
  await seedLiveDocument("systemHealth/gameRemindersCron", { lastRunAt: new Date(), status: "ok", error: null });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Errors (7 days)").locator("..").locator("strong")).toHaveText("1");
  await expect(page.getByRole("table", { name: "Scheduled jobs" }).getByRole("row", { name: /Send game reminders/ })).toContainText("OK");

});

test("errors and health retries an outage and logs it once per session", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("errors-retry@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  const endpoint = "**/usageAccounts";
  await page.route(endpoint, (route) => route.abort());
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("errors-retry@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Errors & health", exact: true }).click();
  const alert = page.getByRole("alert");
  const errors = async () => (await clientErrors()).filter((row) => row.uid === admin && row.screen === "/errors");
  await expect(alert).toContainText("Couldn't load errors and health. Check your connection and try again.");
  await expect.poll(errors).toHaveLength(1);
  const retry = page.getByRole("button", { name: "Try again" });
  const failure = page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/usageAccounts") });
  await retry.click();
  await failure;
  await expect(alert).toBeVisible();
  await page.unroute(endpoint);
  await retry.click();
  await expect(page.getByText("Errors (7 days)")).toBeVisible();
  expect(await errors()).toHaveLength(1);
});
