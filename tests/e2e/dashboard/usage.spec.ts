import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { Download } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { resetData, seedLiveDocument, seedUserProfile } from "../support";
import { createAuthUser, seedTeamAccountsForDashboard } from "./support";

test("E2E-296 usage filters and downloads follow the selected testing round", async ({ page }, info) => {
  await resetData();
  const admin = await createAuthUser("ops@test.com", "password123");
  const uid = await createAuthUser("tester@test.com", "password123");
  await seedTeamAccountsForDashboard([admin]);
  await seedUserProfile(uid, { firstName: "Tester", onboardingDone: true, locationEnabled: true });
  await seedLiveDocument("events/older", { uid, eventName: "check_in", timestamp: new Date("2026-11-16T18:00:00Z") });
  await seedLiveDocument("events/current", { uid, eventName: "check_in", method: "auto", timestamp: Date.parse("2026-11-18T18:00:00Z") });
  await seedLiveDocument("events/team", { uid: admin, eventName: "check_in", timestamp: new Date("2026-11-20T18:00:00Z") });
  const recent = new Date("2026-11-27T18:00:00Z");
  for (const [id, fields] of [
    ["open", { eventName: "app_opened", platform: "ios", displayMode: "standalone" }],
    ["game", { eventName: "match_posted", matchId: "m1", spotsTotal: 1 }],
    ["message", { eventName: "chat_message_sent", matchId: "m1" }],
    ["prompt", { eventName: "still_here_shown", courtId: "court-alpha" }],
    ["answer", { eventName: "still_here_yes", courtId: "court-alpha", playerCount: 2 }],
    ["alert", { eventName: "alert_created", alertId: "a1", alertType: "new_game" }],
    ["alert-open", { eventName: "notification_opened", alertId: "a1", source: "inbox" }],
  ] as const) {
    const timestamp = id === "answer" ? new Date(recent.getTime() + 1000) : recent;
    await seedLiveDocument(`events/${id}`, { uid, timestamp, ...fields });
  }
  const now = "2026-11-30T18:00:00Z";
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("ops@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Usage & engagement" }).click();
  async function assertParity(round: string, days: string) {
    const downloads = new Map<string, Download>();
    const receive = (download: Download) => { downloads.set(download.suggestedFilename(), download); };
    page.on("download", receive);
    await page.getByRole("button", { name: "Export CSV" }).click();
    const names = ["events.csv", "participants.csv", "summary.csv"];
    await expect.poll(() => [...downloads.keys()].sort()).toEqual(names);
    page.off("download", receive);

    const output = info.outputPath(`cli-export-${round}-${days}`);
    await promisify(execFile)(process.execPath, [
      "scripts/exportEvents.mjs", "--round", round, "--days", days, "--as-of", now, "--out", output,
    ], {
      env: {
        ...process.env,
        FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${process.env.E2E_AUTH_PORT ?? "9099"}`,
        FIRESTORE_EMULATOR_HOST: `127.0.0.1:${process.env.E2E_FIRESTORE_PORT ?? "8080"}`,
      },
    });

    for (const name of names) {
      const path = await downloads.get(name)!.path();
      const csv = await readFile(path, "utf8");
      expect(csv).toBe(await readFile(`${output}/${name}`, "utf8"));
      expect(csv).not.toContain(uid);
      expect(csv).not.toContain(admin);
    }
    return readFile(`${output}/events.csv`, "utf8");
  }

  const checkins = page.getByRole("heading", { name: "Check-ins", exact: true }).locator("..").locator("strong");
  await expect(checkins).toHaveText("1");
  await assertParity("sprint5", "14");
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(checkins).toHaveText("0");
  const section = (heading: string) => page.getByRole("heading", { name: heading, exact: true }).locator("..");
  await expect(section("Weekly active").locator("strong")).toHaveText("1");
  await expect(section("Setup funnel")).toContainText("100%");
  await expect(section("Games")).toContainText("Posted1");
  await expect(section("Chats & court data")).toContainText("Games with any chat100%");
  await expect(page.getByRole("table", { name: "Alerts" }).getByRole("row", { name: /New games/ })).toContainText("100%");
  await expect(page.getByRole("table", { name: "Still here prompts" })).toContainText("1 (100%)");
  await page.getByRole("button", { name: "Sprint 4", exact: true }).click();
  await expect(checkins).toHaveText("1");
  await expect(section("Weekly active").locator("strong")).toHaveText("0");
  await expect(section("Games")).toContainText("Posted0");
  await assertParity("sprint4", "7");
  await expect(page.getByRole("table", { name: "Alerts" }).getByRole("row", { name: /New games/ })).not.toContainText("100%");
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(checkins).toHaveText("2");
  const csv = await assertParity("all", "30");
  expect(csv).toContain("P01,2026-11-16 13:00:00,check_in");
  expect(csv).toContain("P01,2026-11-18 13:00:00,check_in");
  expect(csv.trim().split("\n")).toHaveLength(10);
});
