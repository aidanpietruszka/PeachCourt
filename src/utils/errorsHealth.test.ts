import { expect, it } from "vitest";
import { buildErrorsHealth } from "./errorsHealth";
import { selectUsage } from "./usageStats";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const now = Date.parse("2026-11-30T19:00:00Z");

it("aggregates client errors across ranges, excludes team accounts and dashboard logins, handles signed-out sign_in_failed, and matches export IDs", () => {
  const people = [
    { uid: "u-first", signedUpAt: now - 10 * DAY, method: "email", onboardingDone: true },
    { uid: "u-second", signedUpAt: now - 8 * DAY, method: "google", onboardingDone: true },
    { uid: "team-uid", signedUpAt: now - 9 * DAY, method: "email", onboardingDone: true },
  ];
  const usageEvents = [
    { uid: "u-first", eventName: "app_opened", timestamp: now - 2 * DAY, platform: "ios", displayMode: "standalone" },
    { uid: "u-second", eventName: "app_opened", timestamp: now - DAY, platform: "android", displayMode: "browser" },
    { uid: "u-first", eventName: "game_overlap_blocked", timestamp: now - 2 * HOUR, courtId: "c1", action: "join" },
    { uid: "team-uid", eventName: "game_overlap_blocked", timestamp: now - HOUR, courtId: "c1", action: "post" },
    { uid: "u-second", eventName: "confirm_no", timestamp: now - 3 * HOUR, courtId: "c1" },
  ];
  const usage = selectUsage(people, usageEvents, ["team-uid"], "all", 7, now);
  const clientErrors = [
    {
      type: "listener_failed",
      screen: "/courts",
      device: "iPhone",
      browser: "Home Screen",
      appVersion: "1.0.0",
      code: "permission-denied",
      message: "Missing permissions",
      uid: "u-first",
      createdAt: now - 15 * 60_000,
    },
    {
      type: "save_failed",
      screen: "/onboarding",
      device: "iPhone",
      browser: "Safari",
      appVersion: "1.0.0",
      code: "unavailable",
      message: "Offline",
      uid: "u-second",
      createdAt: now - 3 * DAY,
    },
    {
      type: "sign_in_failed",
      screen: "/login",
      device: "Android",
      browser: "Chrome",
      appVersion: "1.0.0",
      code: "auth/wrong-password",
      message: "Bad password",
      uid: null,
      createdAt: now - 2 * HOUR,
    },
    {
      type: "listener_failed",
      screen: "/courts/abc",
      device: "iPhone",
      browser: "Safari",
      appVersion: "1.0.0",
      code: "team-ignore",
      message: "Team",
      uid: "team-uid",
      createdAt: now - HOUR,
    },
    {
      type: "unexpected",
      screen: "/courts",
      device: "Android",
      browser: "Chrome",
      appVersion: "1.0.0",
      code: "prev",
      message: "Previous window",
      uid: "u-first",
      createdAt: now - 9 * DAY,
    },
  ];
  const systemErrors = [
    { functionName: "sendAlertPush", kind: "push_failed", code: "messaging/invalid-registration-token", tokenRemoved: true, createdAt: now - 4 * HOUR },
    { functionName: "sendAlertPush", kind: "push_failed", code: "messaging/internal-error", tokenRemoved: false, createdAt: now - 5 * HOUR },
    { functionName: "onMatchCreated", kind: "function_error", code: "unavailable", tokenRemoved: false, createdAt: now - 6 * HOUR },
    { functionName: "onMatchCreated", kind: "function_error", code: "old", tokenRemoved: false, createdAt: now - 30 * HOUR },
  ];
  const systemHealth = {
    deleteExpiredChatsCron: { lastRunAt: now - 2 * 60_000, status: "ok", error: null },
    gameRemindersCron: { lastRunAt: now - 4 * 60_000, status: "error", error: "timeout" },
  };

  const seven = buildErrorsHealth({
    people,
    events: usageEvents,
    teamUids: ["team-uid"],
    clientErrors,
    systemErrors,
    systemHealth,
    days: 7,
    now,
  });

  expect(seven.summary).toMatchObject({
    total: 3,
    previousTotal: 1,
    delta: 2,
    playersAffected: 2,
    weeklyActive: 2,
    mostCommonType: "listener_failed",
    mostCommonCount: 1,
    mostCommonScreen: "Courts",
  });
  expect(seven.summary.lastError).toMatchObject({
    timestamp: now - 15 * 60_000,
    deviceLabel: "iPhone · Home Screen app",
  });
  expect(seven.byType.map((row) => ({ type: row.type, count: row.count, players: row.players }))).toEqual([
    { type: "listener_failed", count: 1, players: 1 },
    { type: "save_failed", count: 1, players: 1 },
    { type: "sign_in_failed", count: 1, players: 0 },
  ]);
  expect(seven.byScreenDevice).toEqual([
    { screen: "Courts", iphoneHomeScreen: 1, iphoneSafari: 0, android: 0, total: 1 },
    { screen: "Log in", iphoneHomeScreen: 0, iphoneSafari: 0, android: 1, total: 1 },
    { screen: "Onboarding", iphoneHomeScreen: 0, iphoneSafari: 1, android: 0, total: 1 },
  ]);
  expect(seven.daily).toHaveLength(7);
  expect(seven.daily.reduce((sum, row) => sum + row.count, 0)).toBe(3);
  expect(seven.latest.map((row) => row.player)).toEqual([
    usage.participants[0].id,
    "—",
    usage.participants[1].id,
  ]);
  expect(seven.health).toEqual({
    functionErrors: 1,
    pushFailed: 2,
    tokensRemoved: 1,
    overlapBlocked: 1,
    wrongCourtUndone: 1,
    jobs: [
      { id: "deleteExpiredChatsCron", label: "Delete expired chats", runs: "Every 15 min", lastRunAt: now - 2 * 60_000, status: "ok", error: null },
      { id: "gameRemindersCron", label: "Send game reminders", runs: "Every 15 min", lastRunAt: now - 4 * 60_000, status: "error", error: "timeout" },
    ],
  });

  const dayView = buildErrorsHealth({
    people,
    events: usageEvents,
    teamUids: ["team-uid"],
    clientErrors,
    systemErrors,
    systemHealth,
    days: 1,
    now,
  });
  expect(dayView.summary).toMatchObject({ total: 2, previousTotal: 0, delta: 2, playersAffected: 1 });
});

it("excludes team-only and dashboard-login errors and maps the Welcome route '/' to Log in", () => {
  const result = buildErrorsHealth({
    people: [],
    events: [],
    teamUids: ["team-uid"],
    clientErrors: [
      { ...sampleError(), uid: "team-uid" },
      { ...sampleError(), type: "sign_in_failed", screen: "/sign-in", appVersion: "dashboard", uid: null },
    ],
    systemErrors: [],
    systemHealth: {},
    days: 7,
    now,
  });
  expect(result.summary.total).toBe(0);
  expect(result.latest).toEqual([]);

  const welcome = buildErrorsHealth({
    people: [],
    events: [],
    teamUids: [],
    clientErrors: [{ ...sampleError(), screen: "/", uid: null }],
    systemErrors: [],
    systemHealth: {},
    days: 7,
    now,
  });
  expect(welcome.latest[0].screenLabel).toBe("Log in");
});

it("returns empty error state while keeping 24-hour system health counts", () => {
  const result = buildErrorsHealth({
    people: [],
    events: [{ uid: "p1", eventName: "confirm_no", timestamp: now - HOUR, courtId: "c1" }],
    teamUids: [],
    clientErrors: [],
    systemErrors: [],
    systemHealth: {},
    days: 7,
    now,
  });
  expect(result.summary).toMatchObject({
    total: 0,
    previousTotal: 0,
    delta: 0,
    playersAffected: 0,
    weeklyActive: 0,
    mostCommonType: null,
    lastError: null,
  });
  expect(result.latest).toEqual([]);
  expect(result.health.wrongCourtUndone).toBe(1);
  expect(result.health.jobs.map((job) => job.status)).toEqual(["unknown", "unknown"]);
});

it("does not assign the same export ID to two different players", () => {
  const people = [
    { uid: "older", signedUpAt: now - 20 * DAY, method: "email" },
    { uid: "newer", signedUpAt: now - 2 * DAY, method: "email" },
  ];
  const events = [{ uid: "newer", eventName: "app_opened", timestamp: now - 1000 }];
  const usage = selectUsage(people, events, [], "all", 7, now);
  const data = buildErrorsHealth({
    people, events, teamUids: [], systemErrors: [], systemHealth: {}, days: 7, now,
    clientErrors: [{ ...sampleError(), uid: "older" }, { ...sampleError(), uid: "newer" }],
  });
  expect(usage.events[0].participant).toBe("P01");
  expect(data.latest[1].player).toBe("P01");
  expect(data.latest[0].player).not.toBe("P01");
});

it("uses Atlanta midnight for both sides of a seven-day comparison across fall-back", () => {
  const data = buildErrorsHealth({
    people: [], events: [], teamUids: [], systemErrors: [], systemHealth: {}, days: 7,
    now: Date.parse("2026-11-09T17:00:00Z"),
    clientErrors: [{ ...sampleError(), uid: null, createdAt: Date.parse("2026-10-27T04:30:00Z") }],
  });
  expect(data.summary.previousTotal).toBe(1);
});

it("uses the same participant ID as an export with the same rolling 24-hour cutoff", () => {
  const people = [
    { uid: "older", signedUpAt: now - 20 * DAY, method: "email" },
    { uid: "newer", signedUpAt: now - 2 * DAY, method: "email" },
  ];
  const events = [
    { uid: "older", eventName: "app_opened", timestamp: now - 20 * 3_600_000 },
    { uid: "newer", eventName: "app_opened", timestamp: now - 1000 },
  ];
  const usage = selectUsage(people, events, [], "all", 2, now, now - DAY);
  const data = buildErrorsHealth({
    people, events, teamUids: [], systemErrors: [], systemHealth: {}, days: 1, now,
    clientErrors: [{ ...sampleError(), uid: "newer" }, { ...sampleError(), uid: "older", createdAt: now - 20 * HOUR }],
  });
  expect(data.latest.map(({ player }) => player)).toEqual(usage.events.map(({ participant }) => participant).reverse());
});

function sampleError() {
  return { type: "save_failed", screen: "/courts", device: "Android", browser: "Chrome", appVersion: "1", code: "save", message: "Offline", createdAt: now - 1000 };
}

it("bins each error into its Atlanta calendar day around midnight", () => {
  const result = buildErrorsHealth({
    people: [], events: [], teamUids: [], systemErrors: [], systemHealth: {}, days: 7,
    now: Date.parse("2026-11-30T19:00:00Z"),
    clientErrors: ["2026-11-28T04:59:59Z", "2026-11-28T05:00:00Z", "2026-11-30T18:00:00Z"].map((date) => ({
      ...sampleError(), uid: null, createdAt: Date.parse(date),
    })),
  });
  expect(result.daily).toEqual([0, 0, 0, 1, 1, 0, 1].map((count, index) => ({
    day: `2026-11-${24 + index}`, count,
  })));
});

it("deduplicates players across repeated errors, sorts types and screens by count, tracks lastSeen, and handles empty code/message and non-mobile devices", () => {
  const result = buildErrorsHealth({
    people: [
      { uid: "u1", signedUpAt: now - 5 * DAY, method: "email", onboardingDone: true },
      { uid: "u2", signedUpAt: now - 4 * DAY, method: "email", onboardingDone: true },
      { uid: "u3", signedUpAt: now - 3 * DAY, method: "email", onboardingDone: true },
    ],
    events: [],
    teamUids: [],
    clientErrors: [
      { ...sampleError(), type: "listener_failed", screen: "/courts", device: "iPhone", browser: "Safari", uid: "u2", createdAt: now - 30 * 60_000 },
      { ...sampleError(), type: "unexpected", screen: "/profile/edit", device: "Mac", browser: "Chrome", code: "", message: "", uid: "u3", createdAt: now - 5 * HOUR },
      { ...sampleError(), type: "unexpected", screen: "/profile/edit", device: "Mac", browser: "Chrome", code: "", message: "Only message", uid: "u3", createdAt: now - 4 * HOUR },
      { ...sampleError(), type: "save_failed", screen: "/courts", device: "Android", browser: "Chrome", uid: "u1", createdAt: now - 3 * HOUR },
      { ...sampleError(), type: "save_failed", screen: "/settings", device: "Android", browser: "Chrome", uid: "u1", createdAt: now - 2 * HOUR },
      { ...sampleError(), type: "save_failed", screen: "/settings", device: "iPhone", browser: "Home Screen", uid: "u1", createdAt: now - HOUR },
    ],
    systemErrors: [],
    systemHealth: {},
    days: 7,
    now,
  });

  expect(result.summary).toMatchObject({
    total: 6,
    playersAffected: 3,
    mostCommonType: "save_failed",
    mostCommonLabel: "Save failed",
    mostCommonCount: 3,
    mostCommonScreen: "Settings",
  });
  expect(result.byType).toEqual([
    { type: "save_failed", label: "Save failed", count: 3, players: 1, lastSeen: now - HOUR, topScreen: "Settings" },
    { type: "unexpected", label: "Unexpected error", count: 2, players: 1, lastSeen: now - 4 * HOUR, topScreen: "Profile" },
    { type: "listener_failed", label: "Live data couldn't load", count: 1, players: 1, lastSeen: now - 30 * 60_000, topScreen: "Courts" },
  ]);
  expect(result.byScreenDevice).toEqual([
    { screen: "Courts", iphoneHomeScreen: 0, iphoneSafari: 1, android: 1, total: 2 },
    { screen: "Profile", iphoneHomeScreen: 0, iphoneSafari: 0, android: 0, total: 2 },
    { screen: "Settings", iphoneHomeScreen: 1, iphoneSafari: 0, android: 1, total: 2 },
  ]);
  expect(result.latest.map((row) => row.codeAndMessage)).toContain("—");
  expect(result.latest.map((row) => row.codeAndMessage)).toContain("Only message");
});

it("applies 30-day windows, 24-hour previous-period/daily bins, and 24-hour system health cutoffs", () => {
  const clientErrors = [
    { ...sampleError(), uid: null, createdAt: now - HOUR },
    { ...sampleError(), uid: null, createdAt: now - 24 * HOUR },
    { ...sampleError(), uid: null, createdAt: now - 24 * HOUR - 1 },
    { ...sampleError(), uid: null, createdAt: now - 48 * HOUR },
    { ...sampleError(), uid: null, createdAt: now - 48 * HOUR - 1 },
    { ...sampleError(), uid: null, createdAt: now - 15 * DAY },
    { ...sampleError(), uid: null, createdAt: now - 35 * DAY },
  ];
  const systemErrors = [
    { functionName: "sendAlertPush", kind: "push_failed", code: "recent", tokenRemoved: true, createdAt: now - 24 * HOUR },
    { functionName: "sendAlertPush", kind: "push_failed", code: "old", tokenRemoved: true, createdAt: now - 24 * HOUR - 1 },
    { functionName: "onMatchCreated", kind: "function_error", code: "old", tokenRemoved: false, createdAt: now - 24 * HOUR - 1 },
  ];
  const events = [
    { uid: "p1", eventName: "game_overlap_blocked", timestamp: now - 24 * HOUR },
    { uid: "p1", eventName: "game_overlap_blocked", timestamp: now - 24 * HOUR - 1 },
    { uid: "p1", eventName: "confirm_no", timestamp: now - 24 * HOUR },
    { uid: "p1", eventName: "confirm_no", timestamp: now - 24 * HOUR - 1 },
    { uid: "team", eventName: "confirm_no", timestamp: now - HOUR },
  ];

  const dayView = buildErrorsHealth({
    people: [], events, teamUids: ["team"], clientErrors, systemErrors, systemHealth: {}, days: 1, now,
  });
  expect(dayView.summary).toMatchObject({ total: 2, previousTotal: 2, delta: 0 });
  expect(dayView.daily).toEqual([
    { day: "2026-11-29", count: 1 },
    { day: "2026-11-30", count: 1 },
  ]);
  expect(dayView.health).toMatchObject({
    functionErrors: 0,
    pushFailed: 1,
    tokensRemoved: 1,
    overlapBlocked: 1,
    wrongCourtUndone: 1,
  });

  const thirtyView = buildErrorsHealth({
    people: [], events, teamUids: ["team"], clientErrors, systemErrors, systemHealth: {}, days: 30, now,
  });
  expect(thirtyView.daily).toHaveLength(30);
  expect(thirtyView.summary).toMatchObject({ total: 6, previousTotal: 1, delta: 5 });
});
