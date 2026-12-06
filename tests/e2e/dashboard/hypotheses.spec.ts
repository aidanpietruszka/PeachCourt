import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { resetData, seedLiveDocument, seedUserProfile } from "../support";
import { createAuthUser, seedTeamAccountsForDashboard } from "./support";

test("hypotheses filters update Q1 through Q4 and the A/B switches", async ({ page }, info) => {
  await resetData();
  const signedUp = new Date("2026-11-30T12:00:00Z");
  const admin = await createAuthUser("hypotheses-admin@test.com", "password123", signedUp);
  const uid = await createAuthUser("hypotheses-player@test.com", "password123", signedUp);
  const offPlayer = await createAuthUser("hypotheses-off@test.com", "password123", signedUp);
  const noGroupPlayer = await createAuthUser("hypotheses-nogroup@test.com", "password123", signedUp);
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(uid, { firstName: "Player", locationEnabled: true, checkinVariant: "auto_on", autoCheckin: true });
  await seedUserProfile(offPlayer, { firstName: "Off", locationEnabled: true, checkinVariant: "auto_off", autoCheckin: true });
  await seedUserProfile(noGroupPlayer, { firstName: "Plain", locationEnabled: true });
  const when = new Date("2026-11-26T18:00:00Z");
  for (const [id, eventUid, timestamp, eventName, fields] of [
    ["check_in", uid, when, "check_in", { method: "auto" }],
    ["team_check_in", admin, when, "check_in", { method: "auto" }],
    ["match_posted", uid, when, "match_posted", { matchId: "game", spotsTotal: 1 }],
    ["match_joined", uid, when, "match_joined", { matchId: "game", joinSource: "inbox" }],
    ["auto_checkin_changed", uid, when, "auto_checkin_changed", { source: "settings", cause: "user", wasOn: true, isOn: false }],
    ["off_open", offPlayer, new Date(when.getTime() - 2000), "app_opened", { platform: "android" }],
    ["off_perm", offPlayer, new Date(when.getTime() - 1000), "permission_notifications", { granted: true }],
    ["off_switch", offPlayer, when, "auto_checkin_changed", { source: "onboarding", cause: "user", wasOn: false, isOn: true }],
    ["off_trust", offPlayer, when, "trust_rating", { courtId: "court-alpha", rating: 4, liveCount: 2 }],
    ["on_skip", uid, when, "trust_skipped", { courtId: "court-alpha", liveCount: 2 }],
    ["off_alert", offPlayer, when, "alert_created", { alertType: "new_game", alertId: "a1", matchId: "game2" }],
    ["off_alert_open", offPlayer, new Date(when.getTime() + 1000), "notification_opened", { alertId: "a1", source: "push", courtId: "court-alpha" }],
    ["game2_post", uid, when, "match_posted", { matchId: "game2", spotsTotal: 2 }],
    ["game2_join", offPlayer, new Date(when.getTime() + 20 * 60_000), "match_joined", { matchId: "game2", joinSource: "push" }],
    ["game3_post", uid, when, "match_posted", { matchId: "game3", spotsTotal: 1 }],
  ] as const) {
    await seedLiveDocument(`events/${id}`, { eventName, uid: eventUid, timestamp, ...fields });
  }
  const sprint4 = new Date("2026-11-07T17:00:00Z");
  await seedLiveDocument("events/older-check-in", { eventName: "check_in", uid, timestamp: sprint4, method: "manual" });
  await seedLiveDocument("events/older-visit", { eventName: "in_person_count", uid: admin, timestamp: sprint4, appPlayerCount: null, playerCount: 3 });
  await seedLiveDocument("events/visit", { eventName: "in_person_count", uid: admin, timestamp: when, appPlayerCount: 2, playerCount: 3, variant: "auto_on" });
  await page.clock.setFixedTime(new Date("2026-12-08T18:00:00Z"));
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("hypotheses-admin@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: /Hypotheses/ }).click();
  await expect(page.getByRole("button", { name: "Sprint 5" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "14 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/affected by the F1 and F2 bugs/)).toHaveCount(0);
  await expect(page.getByText("Small sample. Treat results as directional.")).toBeVisible();
  const check = async (present: boolean) => {
    const q1 = page.getByRole("table", { name: "Check-ins by variant" });
    await expect(q1.getByRole("row", { name: "Players" }).getByRole("cell").first()).toHaveText(present ? "1" : "0");
    await expect(q1.getByRole("row", { name: "Players" }).getByRole("cell").nth(1)).toHaveText(present ? "1" : "0");
    await expect(q1.getByRole("row", { name: "Check-ins per active player" }).getByRole("cell").first()).toHaveText(present ? "1" : "—");
    await expect(q1.getByRole("row", { name: "Check-ins per active player" }).getByRole("cell").nth(1)).toHaveText(present ? "0" : "—");
    await expect(q1.getByRole("row", { name: "Share of check-ins that were automatic" }).getByRole("cell").first()).toHaveText(present ? "100%" : "—");
    await expect(page.getByText(`No group: ${present ? 1 : 0}`)).toBeVisible();
    await expect(page.getByRole("table", { name: "Live count accuracy" }).getByRole("row", { name: "Same range" }).getByRole("cell").first()).toHaveText(present ? "100%" : "—");
    const trust = page.getByRole("table", { name: "In-app trust prompt" });
    await expect(trust.getByRole("row", { name: "Average rating" }).getByRole("cell").first()).toHaveText(present ? "4" : "—");
    await expect(trust.getByRole("row", { name: "Ratings / skipped" }).getByRole("cell").first()).toHaveText(present ? "1 / 1" : "0 / 0");
    const q3 = page.getByRole("heading", { name: /Do games get joined/ }).locator("..");
    await expect(page.getByText(`Time from posting to first join (${present ? 3 : 0} games)`)).toBeVisible();
    await expect(q3.getByText(present ? "Median time to first join10 min" : "Median time to first join—")).toBeVisible();
    await expect(q3.getByText(present ? "Filled before start33%" : "Filled before start—")).toBeVisible();
    const joinSources = page.getByRole("table", { name: "Join sources" });
    await expect(joinSources.getByRole("row", { name: "Push on" }).getByRole("cell").nth(2)).toHaveText(present ? "100%" : "—");
    await expect(joinSources.getByRole("row", { name: "Push off" }).getByRole("cell").first()).toHaveText(present ? "1" : "0");
    const funnel = page.getByRole("table", { name: "New-game alert funnel" });
    await expect(funnel.getByRole("row", { name: "Push on" }).getByRole("cell").first()).toHaveText(present ? "1" : "0");
    await expect(funnel.getByRole("row", { name: "Push on" }).getByRole("cell").nth(1)).toHaveText(present ? "1 (100%)" : "0 (—)");
    await expect(funnel.getByRole("row", { name: "Push on" }).getByRole("cell").nth(2)).toHaveText(present ? "1 (100%)" : "0 (—)");
    const switches = page.getByRole("table", { name: "A/B setting switches" });
    await expect(switches.getByRole("row", { name: /auto_on/ }).getByRole("cell").nth(3)).toHaveText(present ? "1 (on → off)" : "0 (on → off)");
    await expect(switches.getByRole("row", { name: /auto_off/ }).getByRole("cell").nth(2)).toHaveText(present ? "1 (off → on)" : "0 (off → on)");
    await expect(switches.getByRole("row", { name: /auto_off/ }).getByRole("cell").nth(4)).toHaveText(present ? "1 of 1" : "0 of 0");
  };
  await check(true);
  const assertExport = async (round: string, days: string, rows: string[]) => {
    const download = page.waitForEvent("download", { predicate: (file) => file.suggestedFilename() === "summary.csv" });
    await page.getByRole("button", { name: "Export CSV" }).click();
    const csv = await readFile((await (await download).path())!, "utf8");
    const output = info.outputPath(`hypotheses-cli-${round}`);
    await promisify(execFile)(process.execPath, [
      "scripts/exportEvents.mjs", "--round", round, "--days", days, "--as-of", "2026-12-08T18:00:00Z", "--out", output,
    ], { env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${process.env.E2E_AUTH_PORT ?? "9099"}`,
      FIRESTORE_EMULATOR_HOST: `127.0.0.1:${process.env.E2E_FIRESTORE_PORT ?? "8080"}`,
    } });
    expect(csv).toBe(await readFile(`${output}/summary.csv`, "utf8"));
    for (const row of rows) expect(csv).toContain(row);
  };
  await assertExport("sprint5", "14", [
    "Q1,No group,1,1", "Q1 auto_on,autoShare,100,1", "Q2 All,same,1,1", "Q2 All,rating,4,1",
    "Q2 auto_on,same,1,1", "Q3,total,3,3", "Q4 Push on,push,1,1", "Q4 Push on,joined,1,1",
    "Q4 Push off,inbox,1,1", "A/B switches auto_on,settings,1,1", "A/B switches auto_off,onboarding,1,1",
  ]);

  await page.getByRole("button", { name: "7 days" }).click();
  await check(false);
  await page.getByRole("button", { name: "30 days" }).click();
  await check(true);
  await page.getByRole("button", { name: "Sprint 4" }).click();
  await expect(page.getByRole("table", { name: "Check-ins by variant" }).getByRole("row", { name: "Share of check-ins that were automatic" }).getByRole("cell").first()).toHaveText("0%");
  await expect(page.getByRole("table", { name: "Live count accuracy" }).getByRole("row", { name: "No recent reports" }).getByRole("cell").first()).toHaveText("1");
  await assertExport("sprint4", "30", ["Q1 auto_on,autoShare,0,1", "Q2 All,noReports,1,1", "Q3,total,0,0", "Q4 Push off,inbox,0,0"]);
  await expect(page.getByText(/affected by the F1 and F2 bugs/)).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText(/affected by the F1 and F2 bugs/)).toBeVisible();
  await check(true);
});
