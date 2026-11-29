import { expect, test } from "@playwright/test";
import {
  blockLiveData,
  clientErrors,
  denyUserWrites,
  enableAutoCheckin,
  getUidByEmail,
  loggedEvents,
  newUser,
  resetData,
  restoreFirestoreRules,
  seedChat,
} from "./support";

test.beforeEach(async () => {
  await resetData();
});

test.afterEach(async () => {
  await restoreFirestoreRules();
});

test("E2E-267 a failed chat send keeps the text, shows a friendly message, and logs once", async ({
  browser,
}) => {
  const { context, page, email } = await newUser(browser, "Talker");
  const uid = await getUidByEmail(email);
  await seedChat("kb-send", {
    hostUid: uid,
    playerUids: [uid, "bob"],
    playerNames: ["Talker", "Bob"],
    memberUids: [uid, "bob"],
  });
  await page.goto("/chats/kb-send");

  await blockLiveData(["messages"]);
  const input = page.locator(".game-chat__input");
  await input.fill("Court 2 at 6?");
  await page.locator(".game-chat__send-btn").click();

  await expect(
    page.getByText("Couldn't send your message. Check your connection and try again."),
  ).toBeVisible();
  await expect(input).toHaveValue("Court 2 at 6?");

  await expect
    .poll(async () =>
      (await clientErrors()).filter(
        (e) => e.type === "save_failed" && e.code === "send_message",
      ).length,
    )
    .toBe(1);

  await context.close();
});

test("E2E-268 a failed Settings save reverts the switch, shows a message, and does not log the A/B change", async ({
  browser,
}) => {
  const { context, page, email } = await newUser(browser, "Switcher");
  const uid = await getUidByEmail(email);
  await enableAutoCheckin(uid);
  await page.goto("/settings");

  const toggle = page.locator("ion-toggle[aria-label='Automatic check-in']");
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await denyUserWrites();
  await toggle.click();

  await expect(
    page.getByText("Couldn't save your settings. Check your connection and try again."),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await expect
    .poll(async () =>
      (await clientErrors()).filter(
        (e) => e.type === "save_failed" && e.code === "settings",
      ).length,
    )
    .toBe(1);
  expect(await loggedEvents("auto_checkin_changed")).toHaveLength(0);

  await context.close();
});
