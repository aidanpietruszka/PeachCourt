import { analyticsCsv } from "./analyticsCsv";
import { expect, it } from "vitest";
import { selectUsage, SPRINT_5_START, type UsageEvent } from "./usageStats";

it("shares cutoff, team filtering and anonymized export inputs", () => {
  const people = [
    { uid: "player-secret", signedUpAt: SPRINT_5_START, method: "email", onboardingDone: true },
    { uid: "team-secret", signedUpAt: SPRINT_5_START, method: "email", onboardingDone: true },
  ];
  const events = [
    { uid: "player-secret", timestamp: SPRINT_5_START - 1, eventName: "check_in" },
    { uid: "player-secret", timestamp: SPRINT_5_START, eventName: "app_opened", platform: "ios", displayMode: "standalone" },
    { uid: "team-secret", timestamp: SPRINT_5_START, eventName: "check_in" },
  ];
  const usage = selectUsage(people, events, ["team-secret"], "sprint5", 7, SPRINT_5_START + 60_000);
  expect(usage.events).toEqual([{ participant: "P01", timestamp: SPRINT_5_START, eventName: "app_opened", platform: "ios", displayMode: "standalone" }]);
  expect(usage.participants).toHaveLength(1);
  expect(usage.stats).toMatchObject({ players: 1, weeklyActive: 1, onboarded: 1, checkins: 0, standaloneIos: 1 });
  expect(SPRINT_5_START).toBe(Date.parse("2026-11-17T00:00:00-05:00"));
});

it("derives all usage cards from one selected read model", () => {
  const day = 86_400_000;
  const now = SPRINT_5_START + 5 * day;
  const person = { signedUpAt: SPRINT_5_START, method: "email", onboardingDone: true, autoCheckin: true, locationEnabled: true, notificationsEnabled: true };
  const people = [{ ...person, uid: "a" }, { ...person, uid: "b" }];
  const event = (eventName: string, fields: Record<string, unknown> = {}) => ({
    uid: "a", timestamp: now - day, eventName, ...fields,
  });
  const events = [
    event("app_opened", { platform: "ios", displayMode: "standalone" }),
    event("app_opened", { timestamp: now - 2 * day, platform: "ios", displayMode: "browser" }),
    event("check_in", { method: "auto" }),
    event("check_in", { method: "manual", timestamp: now - 2 * day }),
    event("match_posted", { matchId: "m", spotsTotal: 1 }),
    event("match_joined", { uid: "b", matchId: "m" }),
    event("chat_message_sent", { matchId: "m" }),
    event("game_deleted", { matchId: "m" }), event("host_changed"), event("player_removed"),
    event("still_here_shown", { courtId: "c" }), event("still_here_yes", { courtId: "c" }),
    event("still_here_shown", { courtId: "c" }), event("still_here_changed", { courtId: "c" }),
    event("still_here_shown", { courtId: "c" }), event("still_here_skipped", { courtId: "c" }), event("confirm_no"),
    event("alert_created", { alertType: "new_game", alertId: "one" }),
    event("notification_opened", { alertId: "one", source: "inbox" }),
  ];
  const usage = selectUsage(people, events, [], "sprint5", 7, now);
  expect(usage.stats).toMatchObject({
    players: 2, newThisWeek: 2, signups: 2, finishedSignups: 2, weeklyActive: 1, onboarded: 2,
    locationAllowed: 2, autoEnabled: 2, notificationsEnabled: 2, iosPlayers: 1, standaloneIos: 1,
    checkins: 2, posted: 1, joined: 1, filled: 1, cancelled: 1, handoffs: 1, removed: 1,
    averagePlayers: 2, messagesPerGame: 1, gamesWithChat: 1, returning: 1, dailyActive: 2 / 6,
    checkinPlayers: 1, repeatCheckins: 1, shown: 3, yes: 1, changed: 1, dismissed: 1, wrongCourt: 1,
    openedFromInbox: 1,
  });
  expect(usage.alerts[0]).toEqual({ label: "New games", sent: 1, opened: 1, rate: 100 });
  expect(usage.daily.reduce((total, row) => total + row.auto + row.manual, 0)).toBe(2);
  expect(usage.daily.filter(({ auto, manual }) => auto + manual > 0)).toEqual([
    { day: "2026-11-20", auto: 0, manual: 1 },
    { day: "2026-11-21", auto: 1, manual: 0 },
  ]);
  const csv = analyticsCsv(usage.participants, usage.events, { c: "Court" }, usage, 0);
  expect(csv["events.csv"]).toContain("app_opened");
  expect(csv["summary.csv"]).toContain("Usage & engagement,returning,1,2");
  expect(csv["summary.csv"]).toContain("Alert types,New games open rate (%),100,1");
  expect(csv["participants.csv"]).toContain("P01");
  expect(csv["events.csv"]).not.toMatch(/(^|,)a(,|$)/m);
});

const now = Date.parse("2026-11-30T17:00:00Z");
const day = 86_400_000;

function event(uid: string, eventName: string, timestamp: number, fields: Record<string, unknown> = {}) {
  return { uid, eventName, timestamp, ...fields };
}

it("keeps daily bars chronological when the rolling window begins on the preceding calendar day", () => {
  const start = event("a", "check_in", now - 7 * day + 1);
  const usage = selectUsage([], [start], [], "all", 7, now);
  const dates = usage.daily.map(({ day }) => Date.parse(day));
  expect(dates).toEqual([...dates].sort((first, second) => first - second));
});

it("counts a game as filled only when every spot was occupied at the same time", () => {
  const events = [
    event("host", "match_posted", now - 7, { matchId: "m", spotsTotal: 3 }),
    event("a", "match_joined", now - 6, { matchId: "m" }),
    event("a", "game_left", now - 5, { matchId: "m" }),
    event("b", "match_joined", now - 4, { matchId: "m" }),
    event("b", "game_left", now - 3, { matchId: "m" }),
    event("c", "match_joined", now - 2, { matchId: "m" }),
  ];
  expect(selectUsage([], events, [], "all", 7, now).stats.filled).toBe(0);
});

it("looks up the first check-in before calculating whether the player returned within seven days", () => {
  const events = [
    event("a", "check_in", now - 12 * day),
    event("a", "check_in", now - 2 * day),
    event("a", "check_in", now - day),
  ];
  expect(selectUsage([], events, [], "all", 7, now).stats.repeatCheckins).toBe(0);
});

it("uses the same set of games for the cancellation count and posted denominator", () => {
  const events = [1, 2].map((id) => ({
    uid: "host", eventName: "game_deleted", timestamp: now - id, matchId: String(id),
  }));
  events.push({ uid: "host", eventName: "match_posted", timestamp: now - 60_000, matchId: "1" });
  const { stats } = selectUsage([], events, [], "all", 7, now);
  expect(stats.posted).toBe(1);
  expect(stats.cancelled).toBe(1);
});

it("keeps daily-average denominators aligned with the seven calendar-day bars across fall DST", () => {
  const { daily, stats } = selectUsage([], [], [], "all", 7, Date.parse("2026-11-02T04:30:00Z"));
  expect(daily).toHaveLength(7);
  expect(stats.windowDays).toBe(daily.length);
});

it("does not treat the response to a legacy prompt as part of the new tracked prompt cohort", () => {
  const events: UsageEvent[] = [
    { uid: "a", eventName: "still_here_shown", timestamp: now - 10, courtId: "c" },
    { uid: "a", eventName: "still_here_yes", timestamp: now - 9, courtId: "c" },
    { uid: "b", eventName: "still_here_yes", timestamp: now - 8, courtId: "c" },
  ];
  const { stats } = selectUsage([], events, [], "all", 7, now);
  expect(stats.shown).toBe(1);
  expect(stats.yes).toBe(1);
});

it("does not report more players per game than can fit after players leave and get replaced", () => {
  const events: UsageEvent[] = [
    { uid: "host", eventName: "match_posted", timestamp: now - 4, matchId: "m", spotsTotal: 1 },
    { uid: "a", eventName: "match_joined", timestamp: now - 3, matchId: "m", joinedPlayers: 1 },
    { uid: "a", eventName: "game_left", timestamp: now - 2, matchId: "m" },
    { uid: "b", eventName: "match_joined", timestamp: now - 1, matchId: "m", joinedPlayers: 1 },
  ];
  expect(selectUsage([], events, [], "all", 7, now).stats.averagePlayers).toBe(2);
});

it("uses recorded occupancy and keeps alert groups independent across duplicate opens", () => {
  const at = SPRINT_5_START + 100;
  const events = [
    event("host", "match_posted", at - 4, { matchId: "g", spotsTotal: 2 }),
    event("visitor", "match_joined", at - 3, { matchId: "g", joinedPlayers: 1 }),
    event("other", "match_joined", at - 2, { matchId: "g", joinedPlayers: 2 }),
    event("visitor", "game_left", at - 1, { matchId: "g" }),
    ...["new_game", "host_transferred", "game_reminder", "new_message"].map((alertType) =>
      event("visitor", "alert_created", at, { alertType, alertId: alertType })),
    event("visitor", "notification_opened", at, { alertId: "new_game", source: "inbox" }),
    event("visitor", "notification_opened", at, { alertId: "new_game", source: "inbox" }),
    event("visitor", "notification_opened", at, { alertId: "new_game", source: "push" }),
    event("visitor", "notification_opened", at, { alertId: "new_message", source: "banner" }),
    event("visitor", "notification_opened", at, { alertId: "host_transferred", source: "push" }),
    event("host", "match_posted", at - 4, { matchId: "h", spotsTotal: 2 }),
    event("visitor", "match_joined", at - 3, { matchId: "h", joinedPlayers: 2 }),
  ];
  const usage = selectUsage([], events, [], "sprint5", 7, at);
  expect(usage.stats).toMatchObject({ filled: 2, averagePlayers: 3, openedFromInbox: 1 });
  expect(usage.alerts.map(({ sent, opened, rate }) => [sent, opened, rate])).toEqual([
    [1, 1, 100], [1, 1, 100], [1, 0, 0], [1, 1, 100],
  ]);
});

it("uses inclusive calendar boundaries and counts active days and onboarding separately", () => {
  const boundary = SPRINT_5_START;
  const people = [
    { uid: "a", signedUpAt: boundary, method: "email", onboardingDone: true },
    { uid: "b", signedUpAt: boundary, method: "email", locationEnabled: true, notificationsEnabled: true },
  ];
  const events = [
    event("a", "app_opened", boundary - 1, { displayMode: "browser" }),
    event("a", "app_opened", boundary, { displayMode: "browser" }),
    event("a", "app_opened", boundary + 1, { displayMode: "standalone", platform: "ios" }),
    event("a", "app_opened", boundary + day, { displayMode: "browser" }),
    event("b", "app_opened", boundary + 2 * day, { displayMode: "standalone", platform: "ios" }),
  ];
  expect(selectUsage(people, events, [], "sprint4", 7, boundary + day).events.map((row) => row.timestamp)).toEqual([boundary - 1]);
  const usage = selectUsage(people, events, [], "sprint5", 7, boundary + 2 * day);
  expect(usage.events.map((row) => row.timestamp)).toEqual([boundary, boundary + 1, boundary + day, boundary + 2 * day]);
  expect(usage.stats).toMatchObject({ weeklyActive: 2, returning: 1, dailyActive: 1, onboarded: 1, locationAllowed: 0, notificationsEnabled: 0, iosPlayers: 1, standaloneIos: 1 });
  expect(selectUsage(people, events, [], "all", 7, boundary + 2 * day).events).toHaveLength(5);
});
