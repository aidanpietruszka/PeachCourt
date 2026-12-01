import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import { resetData, restoreFirestoreRules, seedLiveDocument, seedUserProfile, setFirestoreRules, waitForDocument } from "../support";
import { createAuthUser, dashboardErrors, seedTeamAccountsForDashboard } from "./support";

test("data and users searches, filters, blocks self-removal, and updates G1/G3/G4/G6 when toggling team accounts", async ({ browser, page }) => {
  await resetData();
  const admin = await createAuthUser("admin@test.com", "password123");
  const playerA = await createAuthUser("alice@test.com", "password123");
  const playerB = await createAuthUser("maya@test.com", "password123");
  const sprint4NoSports = await createAuthUser("priya@test.com", "password123");
  await createAuthUser("ghost@test.com", "password123");

  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(admin, {
    firstName: "Sam",
    lastName: "Admin",
    sports: ["tennis"],
    skillLevels: { tennis: 4 },
    locationEnabled: true,
    checkinVariant: "auto_on",
    onboardingDone: true,
  });
  await seedUserProfile(playerA, {
    firstName: "Alice",
    lastName: "Player",
    sports: ["tennis", "pickleball"],
    skillLevels: { tennis: 3.5, pickleball: 3 },
    locationEnabled: true,
    checkinVariant: "auto_on",
    onboardingDone: true,
  });
  await seedUserProfile(playerB, {
    firstName: "Maya",
    lastName: "R.",
    sports: ["tennis"],
    skillLevels: { tennis: 3 },
    checkinVariant: "auto_off",
    onboardingDone: false,
  });
  await seedLiveDocument(`users/${sprint4NoSports}`, {
    firstName: "Priya",
    lastName: "K.",
  });

  const now = new Date(Date.now() + 2 * 3_600_000 + 300_000);
  await seedLiveDocument("events/alice-open", {
    uid: playerA,
    eventName: "app_opened",
    platform: "ios",
    displayMode: "standalone",
    timestamp: new Date(now.getTime() - 25 * 3_600_000),
  });
  await seedLiveDocument("events/alice-checkin", {
    uid: playerA,
    eventName: "check_in",
    method: "auto",
    timestamp: new Date(now.getTime() - 24 * 3_600_000),
  });
  await seedLiveDocument("events/alice-recent", {
    uid: playerA,
    eventName: "app_opened",
    platform: "ios",
    displayMode: "standalone",
    timestamp: new Date(now.getTime() - 2 * 60_000),
  });
  await seedLiveDocument("clientErrors/alice-err", {
    type: "listener_failed",
    screen: "/courts",
    device: "iPhone",
    browser: "Safari",
    appVersion: "1.0.0",
    code: "courts",
    message: "",
    uid: playerA,
    createdAt: new Date(now.getTime() - 60_000),
  });

  const aliceContext = await browser.newContext();
  const alicePage = await aliceContext.newPage();

  try {
    await alicePage.goto("/sign-in");
    await alicePage.getByLabel("Email").fill("alice@test.com");
    await alicePage.getByLabel("Password").fill("password123");
    await alicePage.getByRole("button", { name: "Sign in" }).click();
    await expect(alicePage.getByText("This account doesn't have dashboard access.", { exact: true })).toBeVisible();

    await page.clock.setFixedTime(now);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill("admin@test.com");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Data & users", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Data & users", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Users", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "All 4" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Players 3" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Team 1" })).toBeVisible();
    await expect(page.getByText("Showing 4 of 4 · Team accounts are excluded from G3, G4 and G6 results.")).toBeVisible();

    const table = page.getByRole("table", { name: "Users", exact: true });
    await expect(table).not.toContainText("ghost@test.com");

    const row = (text: string) => table.locator("tbody tr", { hasText: text });
    const rowCells = (text: string) => row(text).getByRole("cell");
    await expect(rowCells("admin@test.com")).toHaveText([
      "Sam Admin", "admin@test.com", "Done", "auto_on", "Tennis 4.0", "2 h ago", "",
    ]);
    await expect(row("admin@test.com").getByRole("switch")).toBeChecked();
    await expect(row("admin@test.com").getByRole("switch")).toBeDisabled();

    await expect(rowCells("alice@test.com")).toHaveText([
      "Alice Player", "alice@test.com", "Done", "auto_on", "Tennis 3.5 · Pickleball 3.0", "2 min ago", "",
    ]);
    await expect(row("alice@test.com").getByRole("switch")).not.toBeChecked();
    await expect(row("alice@test.com").getByRole("switch")).toBeEnabled();

    await expect(rowCells("maya@test.com")).toHaveText([
      "Maya R.", "maya@test.com", "Step 2 of 3", "auto_off", "Tennis 3.0", "2 h ago", "",
    ]);
    await expect(rowCells("priya@test.com")).toHaveText([
      "Priya K.", "priya@test.com", "Step 1 of 3", "—", "—", "2 h ago", "",
    ]);

    await page.getByRole("button", { name: "Court details", exact: true }).click();
    await expect(page.getByRole("button", { name: "Court details", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Court details editor is coming in ticket 23.")).toBeVisible();
    await expect(table).toHaveCount(0);
    await page.getByRole("button", { name: "Users", exact: true }).click();
    await expect(table).toBeVisible();

    await page.getByPlaceholder("Search name or email").fill("alice@");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByText("Showing 1 of 4")).toBeVisible();
    await page.getByPlaceholder("Search name or email").fill("Priya");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.getByPlaceholder("Search name or email").fill("nobody-matches");
    await expect(page.getByText("No matching accounts.")).toBeVisible();
    await expect(page.getByText("Showing 0 of 4")).toBeVisible();
    await page.getByPlaceholder("Search name or email").fill("");

    await page.getByRole("button", { name: "Team 1" }).click();
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(row("admin@test.com")).toBeVisible();
    await page.getByRole("button", { name: "Players 3" }).click();
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("button", { name: "All 4" }).click();

    await row("alice@test.com").getByRole("switch").click();
    await expect(row("alice@test.com").getByRole("switch")).toBeChecked();
    await expect(page.getByRole("button", { name: "Players 2" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Team 2" })).toBeVisible();
    await expect.poll(async () => ((await waitForDocument("config/teamAccounts")).uids as string[]).slice().sort()).toEqual([admin, playerA].sort());
    await expect(alicePage.getByRole("heading", { name: "Live activity" })).toBeVisible();

    await page.getByRole("link", { name: "Usage & engagement", exact: true }).click();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Players", exact: true }).locator("..").locator("strong")).toHaveText("3");
    await expect(page.getByRole("heading", { name: "Check-ins", exact: true }).locator("..").locator("strong")).toHaveText("0");

    await page.getByRole("link", { name: "Hypotheses (Q1–Q4)", exact: true }).click();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(page.getByRole("table", { name: "Check-ins by variant" }).locator("tbody tr").first().locator("td").first()).toHaveText("0");

    await page.getByRole("link", { name: "Errors & health", exact: true }).click();
    await expect(page.getByText("Errors (7 days)").locator("..").locator("strong")).toHaveText("0");

    await page.getByRole("link", { name: "Data & users", exact: true }).click();
    await row("alice@test.com").getByRole("switch").click();
    await expect(row("alice@test.com").getByRole("switch")).not.toBeChecked();
    await expect.poll(async () => (await waitForDocument("config/teamAccounts")).uids).toEqual([admin]);
    await expect(alicePage.getByText("This account doesn't have dashboard access.", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Usage & engagement", exact: true }).click();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Players", exact: true }).locator("..").locator("strong")).toHaveText("4");
    await expect(page.getByRole("heading", { name: "Check-ins", exact: true }).locator("..").locator("strong")).toHaveText("1");

    await page.getByRole("link", { name: "Hypotheses (Q1–Q4)", exact: true }).click();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(page.getByRole("table", { name: "Check-ins by variant" }).locator("tbody tr").first().locator("td").first()).toHaveText("1");

    await page.getByRole("link", { name: "Errors & health", exact: true }).click();
    await expect(page.getByText("Errors (7 days)").locator("..").locator("strong")).toHaveText("1");
  } finally {
    await aliceContext.close();
  }
});

test("data and users retries an outage and logs it once per session", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("users-retry@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(admin, { firstName: "Retry", lastName: "Admin", onboardingDone: true });
  const endpoint = "**/usersDirectory";
  await page.route(endpoint, (route) => route.abort());

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("users-retry@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Data & users", exact: true }).click();

  const alert = page.getByRole("alert");
  const errors = async () => (await dashboardErrors()).filter((entry) => entry.uid === admin && entry.screen === "/users");
  await expect(alert).toContainText("Couldn't load data and users. Check your connection and try again.");
  await expect.poll(errors).toMatchObject([{ type: "listener_failed" }]);

  const retry = page.getByRole("button", { name: "Try again" });
  const failure = page.waitForEvent("requestfailed", { predicate: (req) => req.url().endsWith("/usersDirectory") });
  await retry.click();
  await failure;
  await expect(alert).toBeVisible();

  await page.unroute(endpoint);
  await retry.click();
  await expect(page.getByRole("table", { name: "Users", exact: true })).toBeVisible();
  expect(await errors()).toHaveLength(1);
});

test("data and users shows Z11 error, keeps switch state, and logs save_failed when team update fails", async ({ page }) => {
  await resetData();
  const admin = await createAuthUser("users-save-fail@test.com", "password123");
  const player = await createAuthUser("player-save-fail@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(admin, { firstName: "Save", lastName: "Admin", onboardingDone: true });
  await seedUserProfile(player, { firstName: "Save", lastName: "Player", onboardingDone: true });

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("users-save-fail@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Data & users", exact: true }).click();

  const playerSwitch = page.getByRole("switch", { name: "Team account for Save Player" });
  await expect(playerSwitch).not.toBeChecked();

  const rules = readFileSync("firestore.rules", "utf8");
  const denied = rules.replace(/(match \/config\/teamAccounts \{[^}]*allow update: if )[^;]+/, "$1false");
  expect(denied).not.toBe(rules);
  await setFirestoreRules(denied);

  try {
    await playerSwitch.click();
    const alert = page.getByRole("alert");
    await expect(alert).toHaveText("Couldn't update team accounts. Check your connection and try again.");
    await expect(alert).not.toContainText("permission-denied");
    await expect(playerSwitch).not.toBeChecked();
    expect((await waitForDocument("config/teamAccounts")).uids).toEqual([admin]);
    await expect.poll(async () => (await dashboardErrors()).filter((entry) => entry.uid === admin && entry.screen === "/users"))
      .toMatchObject([{ type: "save_failed", code: "permission-denied" }]);
  } finally {
    await restoreFirestoreRules();
  }
});

test("usersDirectory requires a team account and returns all auth accounts", async () => {
  await resetData();
  const member = await createAuthUser("ops-dir@test.com", "password123");
  const player = await createAuthUser("player-dir@test.com", "password123");
  await seedTeamAccountsForDashboard([member]);
  const app = initializeApp({ projectId: "demo-peachcourt", apiKey: "demo-key" }, "users-directory-test");
  try {
    const auth = getAuth(app);
    connectAuthEmulator(auth, `http://127.0.0.1:${process.env.E2E_AUTH_PORT ?? "9099"}`);
    const functions = getFunctions(app, "us-east1");
    connectFunctionsEmulator(functions, "127.0.0.1", Number(process.env.E2E_FUNCTIONS_PORT ?? "5001"));
    const directory = httpsCallable(functions, "usersDirectory");

    await expect(directory()).rejects.toMatchObject({ code: "functions/unauthenticated" });
    const anonymous = await signInAnonymously(auth);
    await expect(directory()).rejects.toMatchObject({ code: "functions/unauthenticated" });
    await anonymous.user.delete();
    await signOut(auth);
    await signInWithEmailAndPassword(auth, "player-dir@test.com", "password123");
    await expect(directory()).rejects.toMatchObject({ code: "functions/permission-denied" });
    await signInWithEmailAndPassword(auth, "ops-dir@test.com", "password123");
    const result = (await directory()).data as Array<{ uid: string; email: string | null; lastSignInAt: number | null }>;
    expect(result).toEqual(expect.arrayContaining([
      { uid: member, email: "ops-dir@test.com", lastSignInAt: expect.any(Number) },
      { uid: player, email: "player-dir@test.com", lastSignInAt: expect.any(Number) },
    ]));
    expect(result).toHaveLength(2);
  } finally {
    await deleteApp(app);
  }
});
