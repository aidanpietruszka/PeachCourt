import { expect, test } from "@playwright/test";
import { checkIn, closeConfirmation, COURTS, dismissFeedbackIfShown, onboardedPlayer, openCourt, postGame, resetData, stubMapTiles, waitForCollection, seedLiveDocument } from "../support";
import { createAuthUser, seedTeamAccountsForDashboard } from "./support";

test("E2E-289 app activity appears live and court pins filter both tables", async ({ browser, page }) => {
  await resetData();
  const uid = await createAuthUser("ops@test.com", "password123");
  await seedTeamAccountsForDashboard([uid]);
  const ana = await onboardedPlayer(browser, "Ana");
  const ben = await onboardedPlayer(browser, "Ben");

  try {
    await stubMapTiles(page);
    await page.clock.install();
    await page.goto("/");
    await page.getByLabel("Email").fill("ops@test.com");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();
    const checkins = page.getByRole("table", { name: "Checked in now" });
    const games = page.getByRole("table", { name: "Open games" });
    await expect(checkins.getByRole("row")).toHaveCount(1);
    await expect(games.getByRole("row")).toHaveCount(1);

    await openCourt(ana.page, COURTS.alpha.name);
    await checkIn(ana.page, 3);
    await closeConfirmation(ana.page);
    await dismissFeedbackIfShown(ana.page);
    await postGame(ana.page, { skill: "Any level" });

    await openCourt(ben.page, COURTS.beta.name);
    await checkIn(ben.page, 2);
    await closeConfirmation(ben.page);
    await dismissFeedbackIfShown(ben.page);
    await postGame(ben.page, { skill: "Any level" });

    await expect.poll(async () => (await waitForCollection("checkins")).map((row) => row.uid).sort()).toEqual([ana.uid, ben.uid].sort());
    await expect.poll(async () => (await waitForCollection("matches")).map((row) => row.hostUid).sort()).toEqual([ana.uid, ben.uid].sort());
    await expect(checkins.getByRole("row")).toHaveCount(3);
    await expect(games.getByRole("row")).toHaveCount(3);
    for (const [title, count] of [
      ["Players checked in", "2"], ["Courts with players", "2"],
      ["Open games", "2"], ["Active chats", "2"],
    ]) {
      const card = page.getByRole("heading", { level: 3, name: title, exact: true }).first().locator("..");
      await expect(card.locator("strong")).toHaveText(count);
    }
    const alphaPin = page.getByRole("button", { name: new RegExp(`^${COURTS.alpha.name} · [0-9]+ min since last report$`) });
    await expect(alphaPin).toHaveCount(1);
    await expect(alphaPin).toHaveText("2–4");
    await alphaPin.focus();
    await page.clock.runFor(2000);
    await expect(alphaPin).toHaveCount(1);
    await expect(alphaPin).toBeFocused();
    await page.keyboard.press("Enter");
    for (const table of [checkins, games]) {
      await expect(table.getByRole("row")).toHaveCount(2);
      await expect(table).toContainText(COURTS.alpha.name);
      await expect(table).not.toContainText(COURTS.beta.name);
    }

    await page.getByRole("button", { name: /Clear filter/ }).click();
    await expect(checkins.getByRole("row")).toHaveCount(3);
    await expect(games.getByRole("row")).toHaveCount(3);
    await page.getByRole("button", { name: new RegExp(`^${COURTS.alpha.name} ·`) }).click();
    await page.clock.fastForward(3_600_000);
    await expect(checkins.getByRole("row")).toHaveCount(1);
    await expect(page.getByRole("button", { name: `${COURTS.alpha.name} · No live report` })).toHaveText("—");
  } finally {
    await ana.context.close();
    await ben.context.close();
  }
});

test("E2E-292 live activity updates all metrics and links current client errors", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("ops@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await stubMapTiles(page);
  const now = new Date("2026-12-01T05:05:00Z");
  const at = (offset: number) => new Date(now.getTime() + offset);
  const hour = 3_600_000;
  await page.clock.install({ time: now });
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("ops@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();

  const metric = (title: string) => page.getByRole("heading", { level: 3, name: title, exact: true }).first().locator("..");
  await expect(metric("Players checked in").locator("strong")).toHaveText("0");
  const courtId = COURTS.alpha.id;

  await seedLiveDocument("checkins/auto", { uid: "auto", courtId, active: true, method: "auto", expiresAt: at(hour), checkedInAt: at(0) });
  await seedLiveDocument("checkins/manual", { uid: "manual", courtId, active: true, method: "manual", expiresAt: at(hour), checkedInAt: at(0) });
  await seedLiveDocument("checkins/team", { uid: admin, courtId, active: true, method: "auto", expiresAt: at(hour), checkedInAt: at(0) });
  await seedLiveDocument(`courtStatus/${courtId}`, { reportedBy: "auto", playerCount: 1, reportedAt: at(-60_000) });
  const match = { courtId, hostUid: "auto", status: "open", sport: "tennis", format: "singles", skillLevel: 3.5 };
  await seedLiveDocument("matches/soon", { ...match, startAt: at(hour) });
  await seedLiveDocument("matches/later", { ...match, startAt: at(hour + 60_000) });
  await seedLiveDocument("matches/ended", { ...match, status: "full", startAt: at(-hour) });
  const event = { uid: "auto", timestamp: at(0) };
  await seedLiveDocument("events/message", { ...event, eventName: "chat_message_sent", matchId: "soon" });
  await seedLiveDocument("events/old-message", { ...event, timestamp: at(-300_001), eventName: "chat_message_sent", matchId: "soon" });
  await seedLiveDocument("events/team-message", { ...event, uid: admin, eventName: "chat_message_sent", matchId: "soon" });
  await seedLiveDocument("events/old-send", { ...event, timestamp: at(-300_001), eventName: "alert_created", alertId: "old" });
  await seedLiveDocument("events/send", { ...event, eventName: "alert_created", alertId: "today" });
  await seedLiveDocument("events/other-send", { ...event, eventName: "alert_created", alertId: "unopened" });
  await seedLiveDocument("events/open", { ...event, eventName: "notification_opened", alertId: "today" });
  await seedLiveDocument("events/old-open", { ...event, eventName: "notification_opened", alertId: "old" });
  await seedLiveDocument("events/legacy-open", { ...event, eventName: "notification_opened", source: "push" });

  for (const [title, count, detail] of [
    ["Players checked in", "2", "1 auto · 1 manual"],
    ["Courts with players", "1", "of 4"],
    ["Open games", "2", "1 start within 1 hour"],
    ["Active chats", "2", "1 messages today"],
    ["Alerts sent today", "2", "3 opened (50%)"],
  ]) {
    await expect(metric(title).locator("strong")).toHaveText(count);
    await expect(metric(title).locator("p")).toHaveText(detail);
  }
  const games = page.getByRole("table", { name: "Open games" });
  await expect(games.getByRole("row").filter({ hasText: "2 msgs" })).toContainText("Singles · T 3.5");
  await expect(page.getByRole("button", { name: `${COURTS.alpha.name} · 1 min since last report` })).toHaveText("Just 1");

  await seedLiveDocument("clientErrors/old", { uid: "auto", createdAt: at(-300_001) });
  await seedLiveDocument("clientErrors/team", { uid: admin, createdAt: at(0) });
  await seedLiveDocument("clientErrors/current", { uid: "auto", createdAt: at(0) });
  const attention = page.getByRole("link", { name: /Needs attention/ });
  await expect(attention).toContainText("1 client error today");
  await attention.click();
  await expect(page).toHaveURL("/errors");
  await expect(page.getByRole("heading", { name: "Errors & health" })).toBeVisible();
});
