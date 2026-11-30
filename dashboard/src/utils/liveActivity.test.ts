import { afterEach, expect, it, vi } from "vitest";
import { liveActivity } from "./liveActivity";

afterEach(() => vi.useRealTimers());

it("counts live rows, ignores team activity, and expires reports and check-ins at one hour", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T15:00:00-05:00"));
  const now = Date.now();
  const data = {
    team: ["team"],
    checkins: [
      { id: "a", uid: "player", courtId: "a", active: true, method: "auto", checkedInAt: now, expiresAt: now + 3_600_000 },
      { id: "b", uid: "team", courtId: "b", active: true, checkedInAt: now, expiresAt: now + 3_600_000 },
    ],
    reports: [{ id: "a", reportedBy: "player", playerCount: 5, reportedAt: now }],
    matches: [{ id: "m", hostUid: "player", courtId: "a", status: "open", startAt: now + 3_600_000 }],
    events: [
      { uid: "player", timestamp: now, matchId: "m", eventName: "chat_message_sent" },
      { uid: "team", timestamp: now, matchId: "m", eventName: "chat_message_sent" },
      { uid: "player", timestamp: now, eventName: "alert_created", alertId: "one" },
      { uid: "player", timestamp: now, eventName: "notification_opened", alertId: "one" },
      { uid: "player", timestamp: now, eventName: "notification_opened", alertId: "one" },
    ],
  };
  expect(liveActivity(data, Date.now())).toMatchObject({
    auto: 1, manual: 0, soon: 1, activeChats: 1, messagesToday: 1, alertsSent: 1, alertsOpened: 1,
    reports: [{ age: 0, id: "a" }], games: [{ messages: 1, id: "m" }],
  });
  vi.advanceTimersByTime(59 * 60_000);
  expect(liveActivity(data, Date.now()).reports[0].age).toBe(59);
  vi.advanceTimersByTime(60_000);
  expect(liveActivity(data, Date.now())).toMatchObject({ auto: 0, checkins: [], reports: [] });
});

it("uses Atlanta midnight and excludes inactive rows and each type of team activity", () => {
  const now = Date.parse("2026-12-01T00:05:00-05:00");
  const hour = 3_600_000;
  const report = { playerCount: 2, reportedBy: "player" };
  const match = { courtId: "court", hostUid: "player", status: "open" };
  const activity = liveActivity({
    team: ["team"],
    checkins: [{ id: "inactive", uid: "player", courtId: "court", active: false, checkedInAt: now, expiresAt: now + hour }],
    reports: [
      { ...report, id: "live", reportedAt: now - hour + 1 },
      { ...report, id: "expired", reportedAt: now - hour },
      { ...report, id: "team", reportedBy: "team", reportedAt: now },
    ],
    matches: [
      { ...match, id: "inside", startAt: now + hour },
      { ...match, id: "outside", startAt: now + hour + 1 },
      { ...match, id: "playing", status: "full", startAt: now - 1 },
      { ...match, id: "team", hostUid: "team", startAt: now },
    ],
    events: [
      { uid: "player", timestamp: now - 300_001, eventName: "chat_message_sent", matchId: "inside" },
      { uid: "player", timestamp: now - 300_000, eventName: "chat_message_sent", matchId: "inside" },
      { uid: "team", timestamp: now, eventName: "chat_message_sent", matchId: "inside" },
      { uid: "team", timestamp: now, eventName: "alert_created", alertId: "team" },
    ],
  }, now);
  expect(activity).toMatchObject({
    checkins: [], reports: [{ id: "live", age: 59 }],
    games: [{ id: "inside", messages: 2 }, { id: "outside", messages: 0 }],
    soon: 1, activeChats: 3, messagesToday: 1, alertsSent: 0,
  });
});

it("counts unique opens on the day they happen and measures the rate for today's sends", () => {
  const now = Date.parse("2026-12-01T00:05:00-05:00");
  const opened = { uid: "player", eventName: "notification_opened", timestamp: now };
  const sent = { uid: "player", eventName: "alert_created", timestamp: now };
  const data = {
    team: [], checkins: [], matches: [], reports: [],
    events: [
      { ...sent, timestamp: now - 300_001, alertId: "yesterday" },
      { ...sent, alertId: "today" },
      { ...sent, alertId: "unopened" },
      { ...opened, alertId: "yesterday" },
      { ...opened, alertId: "today" },
      { ...opened, alertId: "today" },
      opened,
    ],
  };
  expect(liveActivity(data, now)).toMatchObject({
    alertsSent: 2, alertsOpened: 3, alertsOpenedOfTodaySends: 1,
  });
});
