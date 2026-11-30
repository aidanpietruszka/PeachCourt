import { expect, test } from "@playwright/test";
import { freshContext, getUidByEmail, loggedEvents, onboardedPlayer, resetData, seedUserProfile, setStandalone, signInWithGoogle, signUp } from "./support";

for (const standalone of [false, true]) {
test(`E2E-295 logs one ${standalone ? "standalone" : "browser"} app open per session across reloads`, async ({ browser }, info) => {
  await resetData();
  const { page, context, uid } = await onboardedPlayer(browser, "Ana", standalone);
  try {
    const payload = { uid, displayMode: standalone ? "standalone" : "browser", platform: info.project.name === "iPhone" ? "ios" : "android" };
    await expect.poll(() => loggedEvents("app_opened")).toEqual([expect.objectContaining(payload)]);
    await page.reload();
    await expect(page).toHaveURL(/\/courts$/);
    await expect(page.locator("ion-tab-bar")).toBeVisible();
    expect(await loggedEvents("app_opened")).toEqual([expect.objectContaining(payload)]);
  } finally {
    await context.close();
  }
});
}

test.beforeEach(resetData);

async function expectOpens(count: number, uid: string, displayMode = "browser") {
  await expect.poll(() => loggedEvents("app_opened")).toEqual(
    Array.from({ length: count }, () => expect.objectContaining({ uid, displayMode })),
  );
}

test("email sign-up records an open after the profile is created", async ({ page }) => {
  const email = await signUp(page, "Ana");
  await expectOpens(1, await getUidByEmail(email));
});

test("new Google account records no open until the profile exists", async ({ page }) => {
  await page.goto("/signup");
  const email = await signInWithGoogle(page);
  await expect(page).toHaveURL(/\/onboarding$/);
  expect(await loggedEvents("app_opened")).toEqual([]);
  const uid = await getUidByEmail(email);
  await seedUserProfile(uid, { firstName: "Ana" });
  await expectOpens(1, uid);
});

for (const mode of ["browser", "standalone"]) {
  test(`returning Google account opens from ${mode}`, async ({ browser, browserName }) => {
    test.skip(mode === "standalone" && browserName === "webkit", "Verify the Google redirect return on a real iPhone Home Screen app.");
    const first = await freshContext(browser);
    const firstPage = await first.newPage();
    await firstPage.goto("/signup");
    const email = await signInWithGoogle(firstPage);
    await expect(firstPage).toHaveURL(/\/onboarding$/);
    const uid = await getUidByEmail(email);
    await first.close();
    await seedUserProfile(uid, { firstName: "Ana", onboardingDone: true });

    const returning = await freshContext(browser);
    if (mode === "standalone") await setStandalone(returning);
    const page = await returning.newPage();
    await page.goto("/login");
    const chooser = mode === "standalone" ? Promise.resolve(page) : returning.waitForEvent("page");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await (await chooser).getByText(email, { exact: true }).click();
    await expect(page).toHaveURL(/\/courts$/);
    await expectOpens(1, uid, mode);
    await returning.close();
  });
}

test("Welcome navigation does not repeat the same session's open", async ({ browser }) => {
  const { context, page, uid } = await onboardedPlayer(browser, "Ana");
  await expectOpens(1, uid);
  await page.goto("/");
  await expect(page).toHaveURL(/\/courts$/);
  await expectOpens(1, uid);
  await context.close();
});

test("same-tab reload preserves the session and a fresh tab records a new open", async ({ browser }) => {
  const { context, page, uid } = await onboardedPlayer(browser, "Ana");
  await expectOpens(1, uid);
  await page.reload();
  await expect(page).toHaveURL(/\/courts$/);
  await expectOpens(1, uid);
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened).toHaveURL(/\/courts$/);
  await expectOpens(2, uid);
  await context.close();
});

test("a fresh session started by a protected deep link records an open", async ({ browser }) => {
  const { context, uid } = await onboardedPlayer(browser, "Ana");
  await expectOpens(1, uid);
  const deepLink = await context.newPage();
  await deepLink.goto("/notifications");
  await expect(deepLink).toHaveURL(/\/notifications$/);
  await expectOpens(2, uid);
  await context.close();
});

test("back navigation does not repeat the same session's open", async ({ browser }) => {
  const { context, page, uid } = await onboardedPlayer(browser, "Ana");
  await expectOpens(1, uid);
  await page.goto("/notifications");
  await page.goBack();
  await expect(page).toHaveURL(/\/courts$/);
  await expectOpens(1, uid);
  await context.close();
});
