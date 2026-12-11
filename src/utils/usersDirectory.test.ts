import { describe, expect, it } from "vitest";
import { buildUsersDirectory, filterUsersDirectory, formatSportsAndSkill } from "./usersDirectory";

describe("formatSportsAndSkill", () => {
  it("formats sports with numeric and any skill levels", () => {
    expect(formatSportsAndSkill(["tennis", "pickleball"], { tennis: 3.5, pickleball: 3 })).toBe("Tennis 3.5 · Pickleball 3.0");
    expect(formatSportsAndSkill(["tennis"], { tennis: "any" as unknown as number })).toBe("Tennis Any");
    expect(formatSportsAndSkill(["tennis"], {})).toBe("Tennis");
    expect(formatSportsAndSkill(["tennis", "badminton"], undefined)).toBe("Tennis");
    expect(formatSportsAndSkill([], {})).toBe("—");
    expect(formatSportsAndSkill(undefined, undefined)).toBe("—");
  });
});

describe("buildUsersDirectory", () => {
  const now = Date.parse("2026-11-30T19:00:00Z");

  it("builds rows only for accounts with a users doc and handles missing fields and incomplete onboarding", () => {
    const rows = buildUsersDirectory({
      profiles: [
        {
          uid: "admin-1",
          firstName: "Sam",
          lastName: "Heseltine",
          sports: ["tennis", "pickleball"],
          skillLevels: { tennis: 3.5, pickleball: 3 },
          checkinVariant: "auto_on",
          locationEnabled: true,
          onboardingDone: true,
        },
        {
          uid: "step2-user",
          firstName: "Maya",
          lastName: "R.",
          sports: ["tennis"],
          skillLevels: { tennis: 3 },
          checkinVariant: "auto_on",
          onboardingDone: false,
        },
        {
          uid: "step3-user",
          firstName: "Chris",
          lastName: "L.",
          sports: ["pickleball"],
          skillLevels: { pickleball: 3.5 },
          locationEnabled: false,
          onboardingDone: false,
        },
        {
          uid: "no-sports-s4",
          firstName: "Priya",
          lastName: "K.",
        },
      ],
      authUsers: [
        { uid: "admin-1", email: "sam@gatech.edu", lastSignInAt: now - 10 * 60_000 },
        { uid: "step2-user", email: "maya@gatech.edu", lastSignInAt: now - 3 * 3_600_000 },
        { uid: "step3-user", email: "chris@gmail.com", lastSignInAt: null },
        { uid: "no-sports-s4", email: "priya@gatech.edu", lastSignInAt: now - 86_400_000 },
        { uid: "auth-only", email: "ghost@gatech.edu", lastSignInAt: now },
      ],
      events: [
        { uid: "admin-1", timestamp: now - 2 * 60_000 },
        { uid: "step2-user", timestamp: now - 24 * 3_600_000 },
        { uid: "auth-only", timestamp: now - 1000 },
      ],
      teamUids: ["admin-1"],
    });

    expect(rows.map((row) => row.uid)).not.toContain("auth-only");
    expect(rows).toHaveLength(4);

    const byUid = Object.fromEntries(rows.map((row) => [row.uid, row]));
    expect(byUid["admin-1"]).toMatchObject({
      name: "Sam Heseltine",
      email: "sam@gatech.edu",
      onboardingStatus: "Done",
      onboardingComplete: true,
      abGroup: "auto_on",
      sportsAndSkill: "Tennis 3.5 · Pickleball 3.0",
      lastActiveAt: now - 2 * 60_000,
      isTeam: true,
    });
    expect(byUid["step2-user"]).toMatchObject({
      name: "Maya R.",
      onboardingStatus: "Step 2 of 3",
      onboardingComplete: false,
      abGroup: "auto_on",
      lastActiveAt: now - 24 * 3_600_000,
      isTeam: false,
    });
    expect(byUid["step3-user"]).toMatchObject({
      onboardingStatus: "Step 3 of 3",
      onboardingComplete: false,
      abGroup: "—",
      lastActiveAt: null,
      isTeam: false,
    });
    expect(byUid["no-sports-s4"]).toMatchObject({
      onboardingStatus: "Step 1 of 3",
      onboardingComplete: false,
      abGroup: "—",
      sportsAndSkill: "—",
      lastActiveAt: now - 86_400_000,
      isTeam: false,
    });
  });

  it("computes counts and filters by role and search query across name and email", () => {
    const rows = buildUsersDirectory({
      profiles: [
        { uid: "t1", firstName: "Sam", lastName: "Heseltine", onboardingDone: true, sports: ["tennis"], skillLevels: { tennis: 4 } },
        { uid: "p1", firstName: "Maya", lastName: "Lin", onboardingDone: true, sports: ["pickleball"], skillLevels: { pickleball: 3.5 } },
        { uid: "p2", firstName: "", lastName: "", sports: [], skillLevels: {} },
      ],
      authUsers: [
        { uid: "t1", email: "sam@gatech.edu", lastSignInAt: 300 },
        { uid: "p1", email: "maya@example.com", lastSignInAt: 200 },
        { uid: "p2", email: "anon@example.com", lastSignInAt: 100 },
      ],
      events: [],
      teamUids: ["t1"],
    });

    expect(filterUsersDirectory(rows, "all", "")).toMatchObject({
      counts: { all: 3, players: 2, team: 1 },
    });
    expect(filterUsersDirectory(rows, "players", "").items.map((r) => r.uid)).toEqual(["p1", "p2"]);
    expect(filterUsersDirectory(rows, "team", "").items.map((r) => r.uid)).toEqual(["t1"]);
    expect(filterUsersDirectory(rows, "all", "MAYA").items.map((r) => r.uid)).toEqual(["p1"]);
    expect(filterUsersDirectory(rows, "all", "gatech.edu").items.map((r) => r.uid)).toEqual(["t1"]);
    expect(filterUsersDirectory(rows, "players", "gatech.edu").items).toEqual([]);
    expect(filterUsersDirectory(rows, "all", "anon").items[0].name).toBe("Unknown player");
    expect(filterUsersDirectory(rows, "all", "  lin ").items.map((r) => r.uid)).toEqual(["p1"]);
    expect(filterUsersDirectory(rows, "team", "sam@").items.map((r) => r.uid)).toEqual(["t1"]);
    expect(filterUsersDirectory(rows, "all", "missing").items).toEqual([]);
  });

  it("handles missing auth records, null sign-in with events, invalid event timestamps, and sort order", () => {
    const rows = buildUsersDirectory({
      profiles: [
        { uid: "p-old", firstName: "Zoe", lastName: "Alpha", onboardingDone: true },
        { uid: "p-event-only", firstName: "Ben", lastName: "Event", email: "ben@fallback.dev", onboardingDone: true },
        { uid: "p-no-email", firstName: " ", lastName: " ", onboardingDone: false },
        { uid: "t-team", firstName: "Alex", lastName: "Team", onboardingDone: true },
      ],
      authUsers: [
        { uid: "p-old", email: "zoe@test.com", lastSignInAt: 100 },
        { uid: "p-event-only", email: null, lastSignInAt: null },
        { uid: "t-team", email: "alex@test.com", lastSignInAt: 50 },
      ],
      events: [
        { uid: "p-event-only", timestamp: 500 },
        { uid: "p-event-only", timestamp: Number.NaN },
        { uid: "p-old", timestamp: Number.POSITIVE_INFINITY },
      ],
      teamUids: ["t-team"],
    });

    expect(rows.map((row) => row.uid)).toEqual([
      "t-team",
      "p-event-only",
      "p-old",
      "p-no-email",
    ]);
    const byUid = Object.fromEntries(rows.map((row) => [row.uid, row]));
    expect(byUid["p-event-only"]).toMatchObject({
      email: "ben@fallback.dev",
      lastActiveAt: 500,
    });
    expect(byUid["p-no-email"]).toMatchObject({
      name: "Unknown player",
      email: "—",
      lastActiveAt: null,
      onboardingStatus: "Step 1 of 3",
    });
  });
});
