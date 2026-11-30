import { expect, it } from "vitest";
import { hypothesisStats } from "./hypothesisStats";
import type { ExportEvent, Participant } from "./exportStats";
import { analyticsCsv } from "./analyticsCsv";
import { selectUsage, SPRINT_5_START } from "./usageStats";

const person = (id: string, fields: Partial<Participant> = {}): Participant => ({ id, signedUpAt: null, method: "Email", ...fields });
const event = (participant: string, eventName: string, timestamp: number, fields = {}): ExportEvent => ({ participant, eventName, timestamp, ...fields });

it("compares only location-enabled variants and counts distinct user switches", () => {
  const result = hypothesisStats([
    person("a", { variant: "auto_on", locationEnabled: true, autoCheckin: true }),
    person("b", { variant: "auto_on" }),
    person("c", { locationEnabled: true }),
    person("d", { variant: "auto_off", locationEnabled: true, autoCheckin: true }),
    person("e", { variant: "auto_off", locationEnabled: false }),
  ], [
    event("a", "check_in", 1, { method: "auto" }),
    event("a", "check_in", 2),
    event("b", "check_in", 3),
    event("a", "auto_checkin_changed", 4, { cause: "user", source: "settings", wasOn: true, isOn: false }),
    event("a", "auto_checkin_changed", 5, { cause: "user", source: "settings", wasOn: false, isOn: true }),
    event("a", "auto_checkin_changed", 6, { cause: "location", source: "onboarding", wasOn: true, isOn: false }),
    event("d", "auto_checkin_changed", 7, { cause: "user", source: "onboarding", wasOn: false, isOn: true }),
    event("d", "auto_checkin_changed", 8, { cause: "user", source: "settings", wasOn: true, isOn: true }),
    event("e", "auto_checkin_changed", 9, { cause: "user", source: "onboarding", wasOn: false, isOn: true }),
    event("a", "auto_checkin_changed", 10, { cause: "user", source: "onboarding", wasOn: false, isOn: true }),
  ]);
  expect(result.groups[1]).toMatchObject({ total: 2, players: 1, autoOn: 1, onboarding: 1, settings: 0 });
  expect(result.noGroup).toBe(1);
  expect(result.groups[0]).toMatchObject({ total: 2, players: 1, autoOn: 1, perActive: 2, autoShare: 50, onboarding: 0, settings: 1 });
});

it("separates missing live reports and summarizes trust by group", () => {
  const result = hypothesisStats([person("a", { variant: "auto_on", locationEnabled: true }), person("b", { variant: "auto_off", locationEnabled: true })], [
    event("team", "in_person_count", 1, { variant: "auto_on", playerCount: 4, appPlayerCount: 2 }),
    event("team", "in_person_count", 2, { variant: "auto_on", playerCount: 5, appPlayerCount: 2 }),
    event("team", "in_person_count", 3, { playerCount: 9, appPlayerCount: 2 }),
    event("team", "in_person_count", 4, { playerCount: 2 }),
    event("a", "trust_rating", 5, { rating: 4 }),
    event("a", "trust_skipped", 6),
    event("b", "trust_rating", 7, { rating: 2 }),
    event("b", "trust_skipped", 8),
    event("b", "trust_skipped", 9),
  ]);
  expect(result.accuracy[0]).toMatchObject({ same: 1, offOne: 1, offMore: 1, noReports: 1, ratings: 2, skipped: 3, rating: 3 });
  expect(result.accuracy[1]).toMatchObject({ same: 1, offOne: 1, offMore: 0, ratings: 1, skipped: 1, rating: 4 });
  expect(result.accuracy[2]).toMatchObject({ compared: 0, ratings: 1, skipped: 2, rating: 2 });
});

it("uses inclusive join windows and excludes joins at game start", () => {
  const minute = 60_000;
  const result = hypothesisStats([], [
    event("a", "match_posted", 0, { matchId: "one", startAt: 100 * minute, spotsTotal: 1 }),
    event("a", "match_posted", 0, { matchId: "two", startAt: 100 * minute }),
    event("a", "match_posted", 0, { matchId: "three", startAt: 100 * minute }),
    event("b", "match_joined", 30 * minute, { matchId: "one", joinedPlayers: 1 }),
    event("b", "match_joined", 60 * minute, { matchId: "two" }),
    event("b", "match_joined", 100 * minute, { matchId: "three" }),
  ]);
  expect(result.games).toEqual({ total: 3, within30: 1, within60: 2, beforeStart: 2, never: 1, medianMinutes: 45, filled: 1 });
});

it("classifies push at event time and ties alert opens and joins to the same game and player", () => {
  const events = [
    ...["android", "home", "safari", "denied"].flatMap((id) => [
      event(id, "app_opened", 1, { platform: id === "android" || id === "denied" ? "android" : "ios", displayMode: id === "home" ? "standalone" : "browser" }),
      event(id, "permission_notifications", 2, { granted: id !== "denied" }),
    ]),
    event("android", "alert_created", 3, { alertType: "new_game", alertId: "n", matchId: "game" }),
    event("android", "alert_created", 3, { alertType: "new_game", alertId: "untouched", matchId: "game" }),
    event("safari", "notification_opened", 4, { alertId: "untouched" }),
    event("safari", "alert_created", 4, { alertType: "new_game", alertId: "safari-new", matchId: "game" }),
    event("safari", "notification_opened", 5, { alertId: "safari-new" }),
    event("android", "notification_opened", 4, { alertId: "n" }),
    event("android", "notification_opened", 5, { alertId: "n" }),
    event("android", "match_joined", 6, { matchId: "other", joinSource: "push" }),
    event("android", "match_joined", 7, { matchId: "game", joinSource: "push" }),
    event("home", "match_joined", 8, { joinSource: "banner" }),
    event("safari", "match_joined", 9, { matchId: "game", joinSource: "inbox" }),
    event("denied", "match_joined", 10, { joinSource: "browsing" }),
  ];
  const result = hypothesisStats([], events);
  expect(result.push[0]).toMatchObject({ joins: 3, push: 2, banner: 1, inbox: 0, sent: 2, opened: 1, joined: 1 });
  expect(result.push[1]).toMatchObject({ joins: 2, push: 0, banner: 0, inbox: 1, sent: 1, opened: 1, joined: 1 });
});

it("fills a legacy game only when its concurrent roster reaches capacity", () => {
  const result = hypothesisStats([], [
    event("host", "match_posted", 0, { matchId: "filled", spotsTotal: 2 }),
    event("host", "match_posted", 0, { matchId: "not-filled", spotsTotal: 2 }),
    event("a", "match_joined", 1, { matchId: "filled" }),
    event("b", "match_joined", 2, { matchId: "filled" }),
    event("a", "match_joined", 1, { matchId: "not-filled" }),
    event("a", "game_left", 2, { matchId: "not-filled" }),
    event("b", "match_joined", 3, { matchId: "not-filled" }),
  ]);
  expect(result.games.filled).toBe(1);
});

it("uses prior permission for Q4 without counting the earlier session as Q1 activity", () => {
  const usage = selectUsage(["a", "b"].map((uid) => ({
    uid, signedUpAt: SPRINT_5_START, method: "Email", variant: "auto_on", locationEnabled: true,
  })), [
    { uid: "b", eventName: "app_opened", timestamp: SPRINT_5_START - 2, platform: "android" },
    { uid: "b", eventName: "permission_notifications", timestamp: SPRINT_5_START - 1, granted: true },
    { uid: "a", eventName: "check_in", timestamp: SPRINT_5_START },
    { uid: "b", eventName: "match_joined", timestamp: SPRINT_5_START, joinSource: "push" },
  ], [], "sprint5", 14, SPRINT_5_START + 100);
  const result = hypothesisStats(usage.participants, usage.hypothesisEvents);
  expect(result.groups[0].perActive).toBe(1);
  expect(result.push[0]).toMatchObject({ joins: 1, push: 1 });
});

it("exports team visits consistently without exposing admin activity or identity", () => {
  const usage = selectUsage([], [
    { uid: "admin", eventName: "in_person_count", timestamp: SPRINT_5_START, playerCount: 3, appPlayerCount: 2 },
    { uid: "admin", eventName: "check_in", timestamp: SPRINT_5_START },
  ], ["admin"], "sprint5", 14, SPRINT_5_START + 100);
  const csv = analyticsCsv(usage.participants, usage.events, {}, usage);
  expect(csv["summary.csv"]).toContain("Real count accuracy (Q2),In-person counts recorded,1,1");
  expect(csv["summary.csv"]).toContain("Q2 All,same,1,1");
  expect(csv["events.csv"]).not.toContain("admin");
  expect(csv["events.csv"]).not.toContain(",check_in,");
});

it("matches Q4 opens on same-timestamp or slightly skewed events and respects enabled profile fallback", () => {
  const now = SPRINT_5_START + 10_000;
  const usage = selectUsage([{
    uid: "player", method: "Email", signedUpAt: now - 9, notificationsEnabled: true,
  }], [
    { uid: "player", eventName: "app_opened", timestamp: now - 8, platform: "android" },
    { uid: "player", eventName: "permission_notifications", timestamp: now - 7, granted: false },
    { uid: "player", eventName: "notification_opened", timestamp: now - 2, alertId: "alert" },
    { uid: "player", eventName: "alert_created", timestamp: now - 2, alertId: "alert", alertType: "new_game", matchId: "game" },
    { uid: "player", eventName: "match_joined", timestamp: now - 1, matchId: "game", joinSource: "push" },
  ], [], "sprint5", 14, now);
  expect(hypothesisStats(usage.participants, usage.hypothesisEvents).push[0]).toMatchObject({
    joins: 1, push: 1, sent: 1, opened: 1, joined: 1,
  });
});

it("counts app_opened-only players as active in Q1 and excludes unlocated or out-of-range trust data in Q2", () => {
  const result = hypothesisStats([
    person("a", { variant: "auto_on", locationEnabled: true, autoCheckin: true }),
    person("b", { variant: "auto_on", locationEnabled: true }),
    person("off", { variant: "auto_off", locationEnabled: true }),
    person("noLoc", { variant: "auto_on", locationEnabled: false }),
    person("noGrp", { locationEnabled: true }),
  ], [
    event("a", "check_in", 1, { method: "auto" }),
    event("b", "app_opened", 2, { platform: "android" }),
    event("team", "in_person_count", 3, { variant: "auto_on", playerCount: 2, appPlayerCount: 0 }),
    event("noLoc", "trust_rating", 4, { rating: 1 }),
    event("noLoc", "trust_skipped", 5),
    event("noGrp", "trust_rating", 6, { rating: 1 }),
    event("noGrp", "trust_skipped", 7),
    event("a", "trust_rating", 8, { rating: 6 }),
    event("a", "trust_rating", 9, { rating: 0 }),
    event("a", "trust_rating", 10, { rating: 5 }),
  ]);
  expect(result.groups[0]).toMatchObject({ players: 2, autoOn: 1, perActive: 0.5, autoShare: 100 });
  expect(result.groups[1]).toMatchObject({ players: 1, autoOn: 0, perActive: null, autoShare: null });
  expect(result.accuracy[0]).toMatchObject({ visits: 1, compared: 0, noReports: 1, ratings: 1, skipped: 0, rating: 5 });
});

it("stops Q3 counting at game_deleted, keeps first join time, and decrements legacy occupancy on removals", () => {
  const minute = 60_000;
  const result = hypothesisStats([], [
    event("h", "match_posted", 0, { matchId: "del", spotsTotal: 1 }),
    event("p1", "game_deleted", 5 * minute, { matchId: "del" }),
    event("p2", "match_joined", 10 * minute, { matchId: "del", joinedPlayers: 1 }),
    event("h", "match_posted", 0, { matchId: "rem", spotsTotal: 2 }),
    event("p1", "match_joined", 10 * minute, { matchId: "rem", startAt: 50 * minute }),
    event("h", "player_removed", 15 * minute, { matchId: "rem" }),
    event("p2", "match_joined", 40 * minute, { matchId: "rem" }),
  ]);
  expect(result.games).toEqual({
    total: 2, within30: 1, within60: 1, beforeStart: 1, never: 1, medianMinutes: 10, filled: 0,
  });
});

it("ignores non-new_game alerts and updates Q4 push cohort when permissions or display mode change", () => {
  const result = hypothesisStats([], [
    event("p1", "app_opened", 1, { platform: "ios", displayMode: "browser" }),
    event("p1", "permission_notifications", 2, { granted: true }),
    event("p1", "alert_created", 3, { alertType: "game_reminder", alertId: "rem-alert", matchId: "q4-game" }),
    event("p1", "app_opened", 4, { platform: "ios", displayMode: "standalone" }),
    event("p1", "alert_created", 5, { alertType: "new_game", alertId: "g1", matchId: "q4-game" }),
    event("p1", "notification_opened", 6, { alertId: "g1" }),
    event("p1", "permission_notifications", 7, { granted: false }),
    event("p1", "match_joined", 8, { matchId: "q4-game", joinSource: "inbox" }),
  ]);
  expect(result.push[0]).toMatchObject({ sent: 1, opened: 1, joined: 1, joins: 0 });
  expect(result.push[1]).toMatchObject({ sent: 0, opened: 0, joined: 0, joins: 1, inbox: 1 });
});
