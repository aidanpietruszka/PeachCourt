import { expect, test } from "@playwright/test";

test("E2E-288 dashboard Hosting serves a protected deep link", async ({ page }) => {
  test.skip(!process.env.E2E_DASH_HOSTING_URL, "Requires the Firebase Hosting emulator");
  const response = await page.goto("/users");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL("/sign-in");
  await expect(page.getByRole("heading", { name: "PeachCourt Operations" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
});
