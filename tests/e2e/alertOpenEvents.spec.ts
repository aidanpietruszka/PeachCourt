import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { clientErrors, COURTS, loggedEvents, onboardedPlayer, resetData, seedAlert, seedChat, setFirestoreRules, restoreFirestoreRules } from "./support";

test("E2E-290 banner and inbox taps each log one notification open", async ({ browser }) => {
  await resetData();
  const user = await onboardedPlayer(browser, "Ana");
  try {
    const { uid } = user;
    const bannerId = await seedAlert(uid);
    await user.page.locator(".alert-banner").getByRole("button", { name: "View" }).click();
    await expect.poll(() => loggedEvents("notification_opened")).toEqual([
      expect.objectContaining({ source: "banner", courtId: COURTS.alpha.id, uid, alertId: bannerId }),
    ]);
    const inboxId = await seedAlert(uid, { gameCourtId: COURTS.beta.id, gameCourtName: COURTS.beta.name });
    await user.page.goto("/notifications");
    await user.page.locator(".inbox__row").filter({ hasText: COURTS.beta.name }).click();
    await expect.poll(() => loggedEvents("notification_opened")).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventName: "notification_opened", source: "banner", uid, courtId: COURTS.alpha.id, timestamp: expect.any(String) }),
      expect.objectContaining({ eventName: "notification_opened", source: "inbox", uid, courtId: COURTS.beta.id, alertId: inboxId, timestamp: expect.any(String) }),
    ]));
    expect(await loggedEvents("notification_opened")).toHaveLength(2);
  } finally {
    await user.context.close();
  }
});

test("E2E-291 the alert trigger records every alert type without push tokens", async ({ browser }) => {
  await resetData();
  const user = await onboardedPlayer(browser, "Ana");
  try {
    expect(await loggedEvents("alert_created")).toEqual([]);
    const types = ["new_game", "game_reminder", "new_message", "player_joined", "player_left", "player_removed", "host_transferred", "game_deleted"];
    const createdAt = new Date().toISOString();
    const timestamp = new Date(createdAt).getTime();
    const ids = new Map<string, string>();
    for (const type of types) {
      ids.set(type, await seedAlert(user.uid, { type, createdAt: { timestampValue: createdAt } }));
    }
    await expect.poll(() => loggedEvents("alert_created")).toHaveLength(types.length);
    const events = await loggedEvents("alert_created");
    expect(events.map((event) => event.alertType).sort()).toEqual([...types].sort());
    expect(new Set(events.map((event) => event.alertId)).size).toBe(types.length);
    for (const event of events) {
      expect(event).toMatchObject({ uid: user.uid, matchId: "m1", alertId: ids.get(String(event.alertType)) });
      expect(Date.parse(String(event.timestamp))).toBe(timestamp);
    }
  } finally {
    await user.context.close();
  }
});

for (const destination of ["court", "chat"] as const) {
  test(`E2E-293 ${destination} push routes log each alert ID once across reloads`, async ({ browser }) => {
    await resetData();
    const { context, page, uid } = await onboardedPlayer(browser, "Ana");
    try {
      await seedChat("m1", { playerUids: [uid], playerNames: ["Ana"] });
      const path = destination === "court" ? `/courts/${COURTS.alpha.id}` : "/chats/m1";
      const ids = [
        await seedAlert(uid, { type: destination === "court" ? "new_game" : "new_message" }),
        await seedAlert(uid, { type: destination === "court" ? "game_reminder" : "new_message" }),
      ];
      const target = destination === "court" ? page.getByRole("heading", { name: COURTS.alpha.name }) : page.locator(".game-chat__title");
      for (const id of ids) {
        await page.goto(`${path}?src=push&alertId=${encodeURIComponent(id)}`);
        await expect(target).toBeVisible();
        await expect.poll(async () => (await loggedEvents("notification_opened")).filter((event) => event.alertId === id)).toEqual([
          expect.objectContaining({ source: "push", uid, courtId: COURTS.alpha.id }),
        ]);
        await page.reload();
        await expect(target).toBeVisible();
      }
      await page.goto(`${path}?src=push&alertId=${encodeURIComponent(ids[0])}`);
      await expect(target).toBeVisible();
      expect((await loggedEvents("notification_opened")).map((event) => event.alertId).sort()).toEqual([...ids].sort());
    } finally {
      await context.close();
    }
  });
}

for (const source of ["banner", "inbox"] as const) {
  test(`E2E-294 ${source} reports a failed notification activity save`, async ({ browser }) => {
    await resetData();
    const { page, context, uid } = await onboardedPlayer(browser, "Ana");
    const rules = readFileSync("firestore.rules", "utf8");
    const denied = rules.replace("request.resource.data.source in ['push', 'banner', 'inbox']", "request.resource.data.source == 'push'");
    expect(denied).not.toBe(rules);
    try {
      await setFirestoreRules(denied);
      await seedAlert(uid);
      if (source === "banner") {
        await page.locator(".alert-banner").getByRole("button", { name: "View" }).click();
      } else {
        await page.goto("/notifications");
        await page.locator(".inbox__row").filter({ hasText: COURTS.alpha.name }).click();
      }
      await expect(page.locator("ion-toast").filter({
        hasText: "Couldn't save notification activity. Check your connection and try again.",
      })).toBeVisible();
      await expect.poll(async () => (await clientErrors()).filter((error) => error.type === "save_failed" && error.code === "notification_opened")).toEqual([
        expect.objectContaining({ uid }),
      ]);
      expect(await loggedEvents("notification_opened")).toEqual([]);
    } finally {
      await restoreFirestoreRules();
      await context.close();
    }
  });
}
