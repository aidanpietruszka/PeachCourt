import { readFileSync } from "node:fs";
import { restoreFirestoreRules, setFirestoreRules } from "../support";
import { test, expect } from "@playwright/test";
import {
  createAuthUser,
  dashboardErrors,
  removeTeamAccountsDocument,
  resetDashboardData,
  seedTeamAccountsForDashboard,
} from "./support";

const sections = [
  ["/", "Live activity"],
  ["/usage", "Usage & engagement"],
  ["/hypotheses", "Hypotheses (Q1–Q4)"],
  ["/errors", "Errors & health"],
  ["/users", "Data & users"],
] as const;

test.beforeEach(async () => {
  await resetDashboardData();
});

test.afterEach(async () => {
  if (test.info().title.startsWith("E2E-287")) await restoreFirestoreRules();
});

test("E2E-280 signed-out user visiting / is redirected to /sign-in", async ({
  page,
}) => {
  for (const [path] of sections) {
    await page.goto(path);
    await expect(page).toHaveURL("/sign-in");
    await expect(page.getByRole("heading", { name: "PeachCourt Operations" })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("main")).toHaveCount(0);
  }
});

test("E2E-281 admin signs in and sees shell with all sidebar links", async ({
  page,
}) => {
  const uid = await createAuthUser("admin@test.com", "password123");
  await seedTeamAccountsForDashboard([uid]);

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Live activity" })).toBeVisible();
  for (const [path, title] of sections) {
    const link = page.getByRole("link", { name: title });
    await link.click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("main").getByRole("heading", { name: title })).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
  }

  await page.reload();
  await expect(page).toHaveURL("/users");
  await expect(page.getByRole("main").getByRole("heading", { name: "Data & users" })).toBeVisible();
});

test("E2E-282 non-admin user signs in and sees no-access page", async ({
  page,
}) => {
  const admin = await createAuthUser("admin@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await createAuthUser("player@test.com", "password123");

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("player@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();

  const denied = page.getByText("This account doesn't have dashboard access.", { exact: true });
  await expect(denied).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  for (const [path] of sections) {
    await page.goto(path);
    await expect(denied).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("main")).toHaveCount(0);
  }
});

test("E2E-283 wrong password shows Z11 error without Firebase error text", async ({
  page,
}) => {
  await createAuthUser("admin@test.com", "password123");

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("admin@test.com");
  await page.getByLabel("Password").fill("wrongpassword");
  await page.getByRole("button", { name: "Sign in" }).click();

  const error = page.getByText("Couldn't log in. Check your connection and try again.", { exact: true });
  await expect(error).toBeVisible();
  await expect(page.locator("form")).not.toContainText("INVALID_PASSWORD");
  await expect(page.locator("form")).not.toContainText("auth/");
  await expect.poll(dashboardErrors).toEqual([{
    type: "sign_in_failed",
    code: expect.stringMatching(/^auth\//),
    screen: "/sign-in",
    uid: null,
    createdAt: expect.any(String),
  }]);

  await expect(page).toHaveURL(/\/sign-in/);
});

test("E2E-284 admin can sign out and is redirected to /sign-in", async ({
  page,
}) => {
  const uid = await createAuthUser("admin@test.com", "password123");
  await seedTeamAccountsForDashboard([uid]);

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("PeachCourt Ops")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/users");
  await expect(page).toHaveURL("/sign-in");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("E2E-285 sign-in keeps the form values after a network error and can be retried", async ({ page }) => {
  const uid = await createAuthUser("admin@test.com", "password123");
  await seedTeamAccountsForDashboard([uid]);

  await page.goto("/sign-in");
  await page.route("**/accounts:signInWithPassword?*", (route) => route.abort(), { times: 1 });
  await page.getByLabel("Email").fill("admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Couldn't log in. Check your connection and try again.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("admin@test.com");
  await expect(page.getByLabel("Password")).toHaveValue("password123");

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Live activity" })).toBeVisible();
});

for (const membership of ["removed", "missing"] as const) {
  test(`E2E-286 admin loses access on reopening when membership is ${membership}`, async ({ page }) => {
    const uid = await createAuthUser("admin@test.com", "password123");
    await seedTeamAccountsForDashboard([uid]);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill("admin@test.com");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Data & users" }).click();
    await expect(page.getByRole("heading", { name: "Data & users" })).toBeVisible();

    if (membership === "removed") await seedTeamAccountsForDashboard(["another-admin"]);
    else await removeTeamAccountsDocument();

    await expect(page.getByText("This account doesn't have dashboard access.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("This account doesn't have dashboard access.", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Data & users" })).toHaveCount(0);
  });
}

test("E2E-287 dashboard access check reports a failed read and can be retried", async ({ page }) => {
  const uid = await createAuthUser("admin@test.com", "password123");
  await seedTeamAccountsForDashboard([uid]);
  await page.goto("/sign-in");
  const rules = readFileSync("firestore.rules", "utf8");
  const denied = rules.replace(/(match \/config\/teamAccounts \{\s*allow read: if )request.auth != null/, "$1false");
  expect(denied).not.toBe(rules);
  await setFirestoreRules(denied);
  await page.getByLabel("Email").fill("admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Couldn't check dashboard access. Check your connection and try again.");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect.poll(dashboardErrors).toEqual([{
    type: "listener_failed",
    code: "permission-denied",
    screen: "/sign-in",
    uid,
    createdAt: expect.any(String),
  }]);

  await restoreFirestoreRules();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Live activity" })).toBeVisible();
});
