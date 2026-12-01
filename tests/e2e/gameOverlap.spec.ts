import { expect, test, type Page } from "@playwright/test";
import {
  checkIn,
  COURTS,
  gameCard,
  ionButton,
  joinGame,
  loggedEvents,
  newUser,
  onboardedPlayer,
  openCourt,
  postGame,
  resetData,
  seedLiveDocument,
  visibleText,
} from "./support";

test.beforeEach(async () => {
  await resetData();
});

test("E2E-32 conflict note and disabled Join appear when hosted game overlaps", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });

  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  const card = gameCard(a.page, "Ben");
  await expect(card.locator(".match-conflict")).toBeVisible();
  await expect(ionButton(card, "Join")).toHaveAttribute("aria-disabled", "true");
  await a.context.close();
  await b.context.close();
});

test("E2E-33 conflict note appears when joined game overlaps", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  const c = await newUser(browser, "Cal");

  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await openCourt(c.page, COURTS.alpha.name);
  const anaCard = gameCard(c.page, "Ana");
  await joinGame(c.page, anaCard);
  await expect(visibleText(c.page, /You joined Doubles at/)).toBeVisible();

  const benCard = gameCard(c.page, "Ben");
  await expect(benCard.locator(".match-conflict")).toBeVisible();
  await expect(ionButton(benCard, "Join")).toHaveAttribute("aria-disabled", "true");
  await a.context.close();
  await b.context.close();
  await c.context.close();
});

test("E2E-34 no conflict note for your own hosted game", async ({
  browser,
}) => {
  const { context, page } = await newUser(browser, "Ana");
  await openCourt(page, COURTS.alpha.name);
  await postGame(page, { skill: "Any level", time: "10:00" });
  const card = gameCard(page, "Ana");
  await expect(card.locator(".match-conflict")).toHaveCount(0);
  await context.close();
});

test("E2E-35 no conflict note for a game you have already joined", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });

  await openCourt(b.page, COURTS.alpha.name);
  const anaCard = gameCard(b.page, "Ana");
  await joinGame(b.page, anaCard);
  await expect(visibleText(b.page, /You joined Doubles at/)).toBeVisible();

  await expect(anaCard.locator(".match-conflict")).toHaveCount(0);
  await a.context.close();
  await b.context.close();
});

test("E2E-36 conflict note disappears after leaving the conflicting game", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  const benCard = gameCard(a.page, "Ben");
  await expect(benCard.locator(".match-conflict")).toBeVisible();

  const anaCard = gameCard(a.page, "Ana");
  await expect(anaCard).toContainText("Your game");
  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  await expect(gameCard(a.page, "Ben").locator(".match-conflict")).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("E2E-37 games exactly 60 minutes apart do not show a conflict", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "11:00" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  const benCard = gameCard(a.page, "Ben");
  await expect(benCard.locator(".match-conflict")).toHaveCount(0);
  await expect(ionButton(benCard, "Join")).not.toBeDisabled();
  await a.context.close();
  await b.context.close();
});

test("E2E-38 conflict note appears in post modal when time overlaps existing game", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });

  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:00" });

  await ionButton(a.page.locator("ion-footer"), "Post a game").click();
  const form = a.page.locator("ion-modal").filter({ visible: true }).last();
  await form.locator("ion-select").nth(0).click();
  await a.page
    .locator("ion-popover")
    .getByText("Tomorrow", { exact: true })
    .click();
  await form.locator('input[type="time"]').fill("10:30");
  await ionButton(form, "Post game").click();
  const confirmSheet = a.page.locator("ion-modal").filter({ visible: true }).last();
  await expect(confirmSheet.locator(".confirm-sheet__conflict")).toBeVisible();
  await expect(ionButton(confirmSheet, "Post game")).toHaveAttribute("aria-disabled", "true");
  await a.context.close();
  await b.context.close();
});

test("E2E-39 no conflict in post modal when times are exactly 60 min apart", async ({
  browser,
}) => {
  const { context, page } = await newUser(browser, "Ana");
  await openCourt(page, COURTS.alpha.name);
  await postGame(page, { skill: "Any level", time: "10:00" });

  await ionButton(page.locator("ion-footer"), "Post a game").click();
  const form = page.locator("ion-modal").filter({ visible: true }).last();
  await form.locator("ion-select").nth(0).click();
  await page
    .locator("ion-popover")
    .getByText("Tomorrow", { exact: true })
    .click();
  await form.locator('input[type="time"]').fill("11:00");
  await ionButton(form, "Post game").click();
  const confirmSheet = page.locator("ion-modal").filter({ visible: true }).last();
  await expect(confirmSheet.locator(".confirm-sheet__conflict")).toHaveCount(0);
  await expect(ionButton(confirmSheet, "Post game")).not.toBeDisabled();
  await context.close();
});

test("E2E-40 conflict note shows the conflicting game details", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  const conflict = gameCard(a.page, "Ben").locator(".match-conflict");
  await expect(conflict).toContainText("You're already in a game at this time");
  await expect(conflict).toContainText("Leave that game or pick another one.");
  await a.context.close();
  await b.context.close();
});

test("E2E-41 post modal conflict note ends with the 1-hour message", async ({
  browser,
}) => {
  const { context, page } = await newUser(browser, "Ana");
  await openCourt(page, COURTS.alpha.name);
  await postGame(page, { skill: "Any level", time: "10:00" });

  await ionButton(page.locator("ion-footer"), "Post a game").click();
  const form = page.locator("ion-modal").filter({ visible: true }).last();
  await form.locator("ion-select").nth(0).click();
  await page
    .locator("ion-popover")
    .getByText("Tomorrow", { exact: true })
    .click();
  await form.locator('input[type="time"]').fill("10:30");
  await ionButton(form, "Post game").click();
  const confirmSheet = page.locator("ion-modal").filter({ visible: true }).last();
  await expect(confirmSheet.locator(".confirm-sheet__conflict")).toContainText(
    "Pick a time at least 1 hour apart.",
  );
  await context.close();
});

test("E2E-42 cross-court conflict: hosted game at one court blocks join at another", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");

  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });

  await openCourt(b.page, COURTS.beta.name);
  await postGame(b.page, { sport: "Pickleball", skill: "Any level", time: "10:30" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.beta.name);
  const benCard = gameCard(a.page, "Ben");
  await expect(benCard.locator(".match-conflict")).toBeVisible();
  await expect(ionButton(benCard, "Join")).toHaveAttribute("aria-disabled", "true");
  await a.context.close();
  await b.context.close();
});

test("E2E-43 conflict note shows game court name from description", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  const conflict = gameCard(a.page, "Ben").locator(".match-conflict");
  await expect(conflict).toContainText(COURTS.alpha.name);
  await a.context.close();
  await b.context.close();
});

test("E2E-44 check-in confirmation says 1 hour", async ({ browser }) => {
  const { context, page } = await newUser(browser, "Ana");
  await openCourt(page, COURTS.alpha.name);
  await checkIn(page, 2);
  const modal = page.locator("ion-modal").filter({ visible: true }).last();
  await expect(modal).toContainText("1 hour or when you check out");
  await context.close();
});

test("E2E-45 games 45 min apart conflict", async ({ browser }) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:45" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  await expect(
    gameCard(a.page, "Ben").locator(".match-conflict"),
  ).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("E2E-46 games 59 min apart conflict", async ({ browser }) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:59" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  await expect(
    gameCard(a.page, "Ben").locator(".match-conflict"),
  ).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("E2E-47 conflict on both sides: 4:45 blocked by 4:00 and 5:30", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  const c = await newUser(browser, "Cal");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "11:30" });
  await openCourt(c.page, COURTS.alpha.name);
  await postGame(c.page, { skill: "Any level", time: "10:45" });

  await a.page.goto("/courts");
  await openCourt(a.page, COURTS.alpha.name);
  await expect(
    gameCard(a.page, "Cal").locator(".match-conflict"),
  ).toBeVisible();

  await b.page.goto("/courts");
  await openCourt(b.page, COURTS.alpha.name);
  await expect(
    gameCard(b.page, "Cal").locator(".match-conflict"),
  ).toBeVisible();
  await a.context.close();
  await b.context.close();
  await c.context.close();
});

test("E2E-48 non-conflicting users see no conflict note", async ({
  browser,
}) => {
  const a = await newUser(browser, "Ana");
  const b = await newUser(browser, "Ben");
  const c = await newUser(browser, "Cal");
  await openCourt(a.page, COURTS.alpha.name);
  await postGame(a.page, { skill: "Any level", time: "10:00" });
  await openCourt(b.page, COURTS.alpha.name);
  await postGame(b.page, { skill: "Any level", time: "10:30" });

  await openCourt(c.page, COURTS.alpha.name);
  await expect(
    gameCard(c.page, "Ben").locator(".match-conflict"),
  ).toHaveCount(0);
  await a.context.close();
  await b.context.close();
  await c.context.close();
});

test("logs game_overlap_blocked once per game per session on Join and Post game", async ({ browser }) => {
  const player = await onboardedPlayer(browser, "Ana");
  const { context, page, uid } = player;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(10, 0, 0, 0);
  const base = {
    courtId: COURTS.alpha.id, courtName: COURTS.alpha.name, sport: "tennis", format: "singles",
    skillLevel: "any", spotsTotal: 1, playerUids: [], playerNames: [], removedUids: [], status: "open",
    createdAt: new Date(),
  };
  for (const [id, hostUid, hostName, offset] of [
    ["own-first", uid, "Ana", 0], ["own-second", uid, "Ana", 120],
    ["other-first", "ben", "Ben", 30], ["other-second", "bea", "Bea", 150],
  ] as const) {
    await seedLiveDocument(`matches/${id}`, { ...base, hostUid, hostName, startAt: new Date(tomorrow.getTime() + offset * 60_000) });
  }

  async function verifyEvents(action: "join" | "post", count: number) {
    await expect.poll(async () => (await loggedEvents("game_overlap_blocked"))
      .filter((event) => event.uid === uid && event.action === action))
      .toEqual(Array.from({ length: count }, () => ({
        uid, eventName: "game_overlap_blocked", courtId: COURTS.alpha.id, action, timestamp: expect.any(String),
      })));
  }

  async function verifyBlockedJoins(tab: Page, count: number) {
    for (const host of ["Ben", "Bea"]) {
      const card = gameCard(tab, host);
      await expect(card.locator(".match-conflict")).toBeVisible();
      await expect(ionButton(card, "Join")).toHaveAttribute("aria-disabled", "true");
    }
    await verifyEvents("join", count);
  }

  async function verifyBlockedPosts(tab: Page, count: number) {
    await ionButton(tab.locator("ion-footer"), "Post a game").click();
    const form = tab.locator("ion-modal").filter({ visible: true }).last();
    await form.locator("ion-select").nth(0).click();
    await tab.locator("ion-popover").filter({ visible: true }).getByText("Tomorrow", { exact: true }).click();
    const confirm = tab.locator('ion-modal[aria-label="Confirm game"]');
    for (const time of ["10:30", "12:30", "10:30", "12:30"]) {
      await form.locator('input[type="time"]').fill(time);
      await ionButton(form, "Post game").click();
      await expect(confirm.locator(".confirm-sheet__conflict")).toBeVisible();
      await expect(confirm.getByRole("button", { name: "Post game", exact: true })).toBeDisabled();
      await ionButton(confirm, "Go back").click();
      await expect(confirm).toBeHidden();
    }
    await verifyEvents("post", count);
  }

  await openCourt(page, COURTS.alpha.name);
  const courtUrl = page.url();
  await verifyBlockedJoins(page, 2);
  await page.reload();
  await verifyBlockedJoins(page, 2);
  await verifyBlockedPosts(page, 2);
  const freshTab = await context.newPage();
  await freshTab.goto(courtUrl);
  await verifyBlockedJoins(freshTab, 4);
  await verifyBlockedPosts(freshTab, 4);
  await context.close();
});

test("full games and games one hour apart do not emit overlap telemetry", async ({ browser }) => {
  const player = await onboardedPlayer(browser, "Ana");
  const start = Date.now() + 3 * 60 * 60_000;
  const base = {
    courtId: COURTS.alpha.id, courtName: COURTS.alpha.name, sport: "tennis", format: "singles",
    skillLevel: "any", spotsTotal: 1, playerUids: [], playerNames: [], removedUids: [], status: "open",
    createdAt: new Date(),
  };
  await seedLiveDocument("matches/hosted", { ...base, hostUid: player.uid, hostName: "Ana", startAt: new Date(start) });
  await seedLiveDocument("matches/full", {
    ...base, hostUid: "full-host", hostName: "Full Host", startAt: new Date(start + 30 * 60_000),
    playerUids: ["guest"], playerNames: ["Guest"], status: "full",
  });
  await seedLiveDocument("matches/boundary", { ...base, hostUid: "boundary-host", hostName: "Boundary Host", startAt: new Date(start + 60 * 60_000) });
  await openCourt(player.page, COURTS.alpha.name);
  await expect(gameCard(player.page, "Full Host").getByText("Full", { exact: true })).toBeVisible();
  await expect(ionButton(gameCard(player.page, "Boundary Host"), "Join")).not.toHaveAttribute("aria-disabled", "true");
  expect(await loggedEvents("game_overlap_blocked")).toEqual([]);
  await player.context.close();
});
