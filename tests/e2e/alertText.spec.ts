import { expect, test } from "@playwright/test";
import {
  COURTS,
  getUidByEmail,
  newUser,
  openCourt,
  postGame,
  resetData,
  seedAlert,
  waitForCollection,
} from "./support";

test.beforeEach(async () => {
  await resetData();
});

test("E2E-269 a new-game alert shows the D10 inbox title and body in the new format", async ({
  browser,
}) => {
  const ana = await newUser(browser, "Ana");
  const ben = await newUser(browser, "Ben");
  const anaUid = await getUidByEmail(ana.email);

  await openCourt(ben.page, COURTS.alpha.name);
  await postGame(ben.page, { sport: "Tennis", skill: "Any level", time: "10:00" });

  await expect
    .poll(async () =>
      (await waitForCollection("alerts")).filter(
        (a) => a.type === "new_game" && a.recipientUid === anaUid,
      ).length,
    )
    .toBe(1);

  await ana.page.goto("/notifications");
  const row = ana.page.locator(".inbox__row").filter({
    hasText: `at ${COURTS.alpha.name}`,
  });
  await expect(row.locator(".inbox__row-title")).toHaveText(
    new RegExp(`^New \\w+ game at ${COURTS.alpha.name}$`),
  );
  await expect(row.locator(".inbox__row-sub")).toHaveText(
    /^Tennis · (Today|Tomorrow) \d{1,2}:\d{2} (AM|PM) · \d+ spots? open$/,
  );

  await ana.context.close();
  await ben.context.close();
});

test("E2E-278 a new-game alert shows the D4 banner title and body in the new format", async ({
  browser,
}) => {
  const ana = await newUser(browser, "Ana");
  const anaUid = await getUidByEmail(ana.email);
  const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  startAt.setHours(18, 0, 0, 0);

  await openCourt(ana.page, COURTS.alpha.name);

  await seedAlert(anaUid, {
    gameCourtName: COURTS.alpha.name,
    gameSport: "pickleball",
    gameFormat: "doubles",
    gameSkill: 3,
    gameStartAt: { timestampValue: startAt.toISOString() },
    spotsOpen: 2,
  });

  await expect(ana.page.locator(".alert-banner")).toBeVisible({ timeout: 8_000 });
  await expect(ana.page.locator(".alert-banner__title")).toHaveText(
    new RegExp(`^New doubles game at ${COURTS.alpha.name}$`),
  );
  await expect(ana.page.locator(".alert-banner__sub")).toHaveText(
    /^Pickleball · 3\.0 · (Today|Tomorrow) \d{1,2}:\d{2} (AM|PM) · 2 spots open$/,
  );

  await ana.context.close();
});

test("E2E-279 a game-reminder alert shows the D10 inbox body with the time", async ({
  browser,
}) => {
  const ana = await newUser(browser, "Ana");
  const anaUid = await getUidByEmail(ana.email);
  const startAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  startAt.setHours(18, 0, 0, 0);

  await seedAlert(anaUid, {
    type: "game_reminder",
    gameCourtName: COURTS.alpha.name,
    gameSport: "tennis",
    gameFormat: "doubles",
    gameStartAt: { timestampValue: startAt.toISOString() },
  });

  await ana.page.goto("/notifications");

  const reminderRow = ana.page
    .locator(".inbox__row")
    .filter({ hasText: "Starts in 1 hour" })
    .first();
  await expect(reminderRow).toBeVisible({ timeout: 8_000 });
  await expect(reminderRow.locator(".inbox__row-title")).toHaveText("Starts in 1 hour");
  await expect(reminderRow.locator(".inbox__row-sub")).toHaveText(
    new RegExp(`^Doubles at ${COURTS.alpha.name} · \\d{1,2}:\\d{2} (AM|PM)$`),
  );

  await ana.context.close();
});
