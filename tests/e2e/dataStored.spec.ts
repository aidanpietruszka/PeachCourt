import { expect, test } from "@playwright/test";
import { freshContext, newUser, resetData } from "./support";

test.beforeEach(async () => {
  await resetData();
});

test("E2E-265 onboarding step 2 explains location history is not stored", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  const page = await context.newPage();
  const email = `priya-${Date.now()}@test.dev`;
  await page.goto("/signup");
  await page.getByPlaceholder("Name (optional)").fill("Priya");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (6+ characters)").fill("secret123");
  await page.getByPlaceholder("Confirm password").fill("secret123");
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 30_000 });

  await page.getByLabel("First name").fill("Priya");
  await page.getByLabel("Last name").fill("Test");
  await page.getByRole("button", { name: "Tennis" }).click();
  await page.locator(".onboarding__skill-row").first().click();
  await expect(page.locator("ion-action-sheet")).toBeVisible();
  await page.locator("ion-action-sheet button").filter({ hasText: "3.5" }).click();
  await page.getByRole("button", { name: "Next" }).click();

  await expect(page.getByText("Use your location")).toBeVisible();
  await expect(
    page.getByText(
      "We never store your location history — only your distance from the court when you check in.",
    ),
  ).toBeVisible();

  await context.close();
});

test("E2E-266 the stored sheet lists every data category and the privacy subtitle", async ({
  browser,
}) => {
  const { context, page } = await newUser(browser, "Priya");
  await page.goto("/settings");
  await page.getByText("See what's stored").click();

  const sheet = page.locator("ion-modal");
  await expect(
    sheet.getByText("Everything we keep about you. Never your location history."),
  ).toBeVisible();
  await expect(sheet.getByText("What PeachCourt stores")).toBeVisible();
  await expect(sheet.getByText("Priya T.")).toBeVisible();
  await expect(sheet.getByText("and email address")).toBeVisible();
  await expect(sheet.getByText("Sports and skill levels")).toBeVisible();
  await expect(sheet.getByText("Location and alert preferences")).toBeVisible();
  await expect(
    sheet.getByText("Games you posted or joined, and your chat messages"),
  ).toBeVisible();
  await expect(
    sheet.getByText(
      "Check-ins and court reports, with your distance from the court",
    ),
  ).toBeVisible();
  await expect(sheet.getByText("Alerts sent to you")).toBeVisible();
  await expect(
    sheet.getByText("App activity and error reports, to improve PeachCourt"),
  ).toBeVisible();
  await expect(
    sheet.getByText("Delete my account and data removes all of it."),
  ).toBeVisible();

  await context.close();
});
