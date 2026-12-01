import { readFileSync } from "node:fs";
import { chromium, devices, expect, test, webkit, type Page } from "@playwright/test";
import { COURTS, onboardedPlayer, resetData, seedUserProfile, seedLiveDocument, restoreFirestoreRules, setFirestoreRules, waitForDocument } from "../support";
import { createAuthUser, dashboardErrors, seedTeamAccountsForDashboard } from "./support";

async function openEditor(page: Page, seed?: () => Promise<void>) {
  await resetData();
  await seed?.();
  const admin = await createAuthUser("courts-admin@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(admin, { firstName: "Court", lastName: "Admin", onboardingDone: true });
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("courts-admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Data & users" }).click();
  await page.getByRole("button", { name: "Court details" }).click();
  await page.getByRole("searchbox", { name: "Search courts" }).fill("Beta");
  await page.getByRole("button", { name: /Beta Park/ }).click();
  return admin;
}

for (const [engine, browserType, device] of [["WebKit", webkit, "iPhone 14"], ["Chromium", chromium, "Pixel 7"]] as const) {
  test(`edits a missing court and updates the player app live on ${engine}`, async ({ page }) => {
    const browser = await browserType.launch();
    try {
      const admin = await openEditor(page);
      const player = await onboardedPlayer(browser, "Tester", false, devices[device]);
      await player.page.clock.setFixedTime(new Date("2026-11-30T18:00:00Z"));
      await player.page.reload();
      await player.page.locator(".courts-page__list-header .courts-chip--filter").click();
      await player.page.getByText("Open now", { exact: true }).click();
      await player.page.getByRole("button", { name: /Show .*courts/i }).click();
      const beta = player.page.locator(".courts-page__list ion-item").filter({ hasText: COURTS.beta.name });
      await expect(beta).toHaveCount(0);

      const detail = await player.context.newPage();
      await detail.goto(`/courts/${COURTS.beta.id}`);
      const toggle = detail.locator(".court-details__toggle");
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
      await expect(detail.getByText("Queue by the south gate")).toHaveCount(0);
      await page.getByRole("button", { name: /Missing details/ }).click();
      await expect(page.getByRole("button", { name: /Beta Park/ })).toContainText("Hours");
      await page.getByRole("button", { name: "Add hours" }).click();
      await page.getByLabel("Open", { exact: true }).fill("08:00");
      await page.getByLabel("Close", { exact: true }).fill("21:00");
      await page.getByLabel("Walk-on rules").fill("Queue by the south gate");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("status")).toHaveText("Court saved.");
      expect(await waitForDocument(`courts/${COURTS.beta.id}`)).toMatchObject({
        openingHours: [{ days: "Daily", open: "08:00", close: "21:00" }],
        walkOnRules: "Queue by the south gate", editedBy: admin, editedAt: expect.any(String),
      });
      await expect(beta).toBeVisible();
      await expect(detail.getByText("Queue by the south gate")).toBeVisible();
    } finally {
      await browser.close();
    }
  });
}

test("validates the form, retains edits on a failed save, and cancels to saved values", async ({ page }) => {
  const admin = await openEditor(page);
  const count = page.getByLabel("Tennis courts");
  await count.fill("2.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("Enter whole court counts");
  await count.fill("8");
  const rules = readFileSync("firestore.rules", "utf8");
  const denied = rules.replace(/(match \/courts\/\{courtId\} \{[^}]*allow update: if )[^;]+/, "$1false");
  expect(denied).not.toBe(rules);
  await setFirestoreRules(denied);
  try {
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert")).toHaveText("Couldn't save the court. Check your connection and try again.");
    await expect(count).toHaveValue("8");
    expect((await waitForDocument(`courts/${COURTS.beta.id}`)).tennisCourts).toBe(2);
    await expect.poll(async () => (await dashboardErrors()).filter((entry) => entry.uid === admin && entry.type === "save_failed")).toHaveLength(1);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(count).toHaveValue("2");
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await restoreFirestoreRules();
  }
});

test("searches, filters, and saves every field with audit metadata", async ({ page }) => {
  const { id, ...complete } = COURTS.alpha;
  const admin = await openEditor(page, () => seedLiveDocument(`courts/${id}-complete`, {
    ...complete, name: "A Complete Court", reservationInfo: "Walk in",
  }));
  const list = page.getByRole("region", { name: "Court list" }).getByRole("listitem");
  await expect(list).toHaveCount(1);
  await expect(list).toContainText(["Beta Park"]);
  await page.getByRole("searchbox", { name: "Search courts" }).clear();
  await expect(list.first()).toContainText("Alpha Tennis Center");
  await expect(list.filter({ hasText: "A Complete Court" })).toHaveCount(1);
  await page.getByRole("button", { name: /^Missing details/ }).click();
  await expect(list.filter({ hasText: "A Complete Court" })).toHaveCount(0);
  await expect(list.filter({ hasText: "Beta Park" })).toContainText("Hours, Lights, Walk-on rules, Reservation info, Surface, Pickleball lines missing");
  await page.getByRole("button", { name: /Beta Park/ }).click();
  await page.getByRole("button", { name: "Add hours" }).click();
  await page.getByLabel("Days").fill("Mon–Fri");
  await page.getByLabel("Open", { exact: true }).fill("08:00");
  await page.getByLabel("Close", { exact: true }).fill("21:00");
  await page.getByLabel("Walk-on rules").fill("Queue at south gate");
  await page.getByLabel("Reservation info").fill("Phone booking");
  await page.getByLabel("Surface", { exact: true }).fill("Clay");
  await page.getByLabel("Tennis courts").fill("0");
  await page.getByLabel("Pickleball courts").fill("3");
  await page.getByRole("group", { name: "Lights", exact: true }).getByRole("button", { name: "Yes" }).click();
  await page.getByRole("group", { name: "Pickleball lines", exact: true }).getByRole("button", { name: "No", exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Court saved.");
  await expect(list.filter({ hasText: "Beta Park" })).toHaveCount(0);
  const path = `courts/${COURTS.beta.id}`;
  const saved = await waitForDocument(path);
  expect(saved).toMatchObject({
    openingHours: [{ days: "Mon–Fri", open: "08:00", close: "21:00" }],
    walkOnRules: "Queue at south gate", reservationInfo: "Phone booking", surfaces: ["Clay"],
    tennisCourts: 0, pickleballCourts: 3, hasLights: true, pickleballLines: false,
    editedBy: admin, editedAt: expect.any(String),
  });
  await page.reload();
  await page.getByRole("button", { name: "Court details" }).click();
  await page.getByRole("button", { name: "Beta Park", exact: true }).click();
  await expect(page.getByText(/Last edited by Court Admin/)).toBeVisible();
  await expect(page.getByLabel("Tennis courts")).toHaveValue("0");
  await expect(page.getByLabel("Days")).toHaveValue("Mon–Fri");
  await expect(page.getByLabel("Reservation info")).toHaveValue("Phone booking");
  await page.getByLabel("Tennis courts").fill("9");
  await page.getByLabel("Reservation info").fill("New draft");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("Tennis courts")).toHaveValue("0");
  await expect(page.getByLabel("Reservation info")).toHaveValue("Phone booking");
  expect(await waitForDocument(path)).toEqual(saved);
});

test("retains an offline draft and saves it after reconnecting", async ({ page, context }) => {
  await openEditor(page);
  const count = page.getByLabel("Tennis courts");
  await count.fill("8");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toHaveText("Couldn't save the court. Check your connection and try again.");
  await expect(count).toHaveValue("8");
  const path = `courts/${COURTS.beta.id}`;
  expect((await waitForDocument(path)).tennisCourts).toBe(2);
  await context.setOffline(false);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Court saved.");
  expect((await waitForDocument(path)).tennisCourts).toBe(8);
});


test("shows an error and retry button when courts fail to load", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("fail-load@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(admin, { firstName: "Fail", lastName: "Load", onboardingDone: true });
  const rules = readFileSync("firestore.rules", "utf8");
  const denied = rules.replace(/(match \/courts\/\{courtId\} \{[^}]*allow read: if )[^;]+/, "$1false");
  expect(denied).not.toBe(rules);
  await setFirestoreRules(denied);
  try {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill("fail-load@test.com");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Data & users" }).click();
    await page.getByRole("button", { name: "Court details" }).click();
    await expect(page.getByRole("alert")).toContainText("Couldn't load courts. Check your connection and try again.");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  } finally {
    await restoreFirestoreRules();
  }
});

test("clears known switches while preserving an unchanged legacy schedule", async ({ page }) => {
  const { id, ...court } = COURTS.beta;
  await openEditor(page, () => seedLiveDocument(`courts/${id}`, {
    ...court, hasLights: true, pickleballLines: false, openingHours: [null],
  }));
  for (const label of ["Lights", "Pickleball lines"]) {
    await page.getByRole("group", { name: label, exact: true }).getByRole("button", { name: "Unknown" }).click();
  }
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Court saved.");
  expect(await waitForDocument(`courts/${id}`)).toMatchObject({ hasLights: null, pickleballLines: null, openingHours: [null] });
  await page.reload();
  await page.getByRole("button", { name: "Court details" }).click();
  await page.getByRole("button", { name: /Beta Park/ }).click();
  for (const label of ["Lights", "Pickleball lines"]) {
    await expect(page.getByRole("group", { name: label, exact: true }).getByRole("button", { name: "Unknown" })).toHaveAttribute("aria-pressed", "true");
  }
  await expect(page.getByRole("button", { name: /Beta Park/ })).toContainText("Hours, Lights");
});
