import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let env: RulesTestEnvironment;

const minutesFromNow = (minutes: number) =>
  Timestamp.fromMillis(Date.now() + minutes * 60_000);

const asUser = (uid: string) =>
  env.authenticatedContext(uid).firestore() as unknown as Firestore;
const asGuest = () =>
  env.unauthenticatedContext().firestore() as unknown as Firestore;
const asAnonymous = (uid = "anon-uid") =>
  env
    .authenticatedContext(uid, { firebase: { sign_in_provider: "anonymous" } })
    .firestore() as unknown as Firestore;

async function seed(path: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore() as unknown as Firestore, path), data);
  });
}

async function seedOnboarded(...uids: string[]) {
  for (const uid of uids) {
    await seed(`users/${uid}`, {
      firstName: "Test",
      lastName: "User",
      sports: ["tennis"],
      skillLevels: { tennis: 3.5 },
      locationEnabled: true,
      onboardingDone: true,
    });
  }
}

function checkinData(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    courtId: "court-1",
    playerCount: 2,
    checkedInAt: minutesFromNow(0),
    scheduledArrivalAt: minutesFromNow(0),
    durationMinutes: 60,
    expiresAt: minutesFromNow(60),
    distance: 25,
    timeToCheckIn: 1800,
    active: true,
    ...overrides,
  };
}

function activeCheckinData(uid: string, courtId = "court-1") {
  return {
    uid,
    checkinId: "checkin-1",
    courtId,
    playerCount: 2,
    checkedInAt: minutesFromNow(0),
    scheduledArrivalAt: minutesFromNow(0),
    durationMinutes: 60,
    expiresAt: minutesFromNow(60),
  };
}

function matchData(hostUid: string, overrides: Record<string, unknown> = {}) {
  return {
    courtId: "court-1",
    courtName: "City Park",
    sport: "tennis",
    hostUid,
    hostName: "Sam",
    format: "doubles",
    startAt: minutesFromNow(60),
    skillLevel: 3.5,
    spotsTotal: 3,
    playerUids: [],
    playerNames: [],
    status: "open",
    createdAt: minutesFromNow(0),
    ...overrides,
  };
}

function eventData(
  uid: string,
  eventName: string,
  fields: Record<string, unknown>,
) {
  return { uid, eventName, timestamp: Timestamp.now(), ...fields };
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-peachcourt",
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
});

afterAll(async () => {
  await env.cleanup();
});

describe("courts", () => {
  it("R-01 anyone can read a court", async () => {
    await seed("courts/court-1", { name: "Piedmont Park" });
    await assertSucceeds(getDoc(doc(asGuest(), "courts/court-1")));
  });

  it("R-02 a non-team account cannot create a court", async () => {
    await assertFails(
      setDoc(doc(asUser("alice"), "courts/court-1"), { name: "Fake" }),
    );
  });
});

describe("checkins", () => {
  beforeEach(async () => {
    await seedOnboarded("alice", "bob");
  });

  it("R-03 a user can create their own check-in", async () => {
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "checkins"), checkinData("alice")),
    );
  });

  it("R-04 a user cannot check in as someone else", async () => {
    await assertFails(
      addDoc(collection(asUser("alice"), "checkins"), checkinData("bob")),
    );
  });

  it("R-05 a signed-out user cannot check in", async () => {
    await assertFails(
      addDoc(collection(asGuest(), "checkins"), checkinData("alice")),
    );
  });

  it("R-06 head count must be a valid range minimum", async () => {
    const db = asUser("alice");
    for (const bad of [0, 3, 4, 6, 20, 21]) {
      await assertFails(
        addDoc(
          collection(db, "checkins"),
          checkinData("alice", { playerCount: bad }),
        ),
      );
    }
    await assertFails(
      addDoc(
        collection(db, "checkins"),
        checkinData("alice", { playerCount: 2.5 }),
      ),
    );
    for (const ok of [1, 2, 5, 9, 16]) {
      await assertSucceeds(
        addDoc(
          collection(db, "checkins"),
          checkinData("alice", { playerCount: ok }),
        ),
      );
    }
  });

  it("R-06b method auto and manual are accepted as extra fields on checkins and activeCheckins", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "checkins"),
        checkinData("alice", { method: "auto" }),
      ),
    );
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "checkins"),
        checkinData("alice", { method: "manual" }),
      ),
    );
    await seed("activeCheckins/alice", activeCheckinData("alice"));
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "activeCheckins/alice"), {
        ...activeCheckinData("alice"),
        method: "auto",
      }),
    );
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "activeCheckins/alice"), {
        ...activeCheckinData("alice"),
        method: "manual",
      }),
    );
  });

  it("R-07 duration must be an allowed value", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "checkins"),
        checkinData("alice", { durationMinutes: 45 }),
      ),
    );
  });

  it("R-08 other users can read active check-ins but not inactive ones", async () => {
    await seed("checkins/active", checkinData("alice"));
    await seed("checkins/old", checkinData("alice", { active: false }));
    await assertSucceeds(getDoc(doc(asUser("bob"), "checkins/active")));
    await assertFails(getDoc(doc(asUser("bob"), "checkins/old")));
    await assertSucceeds(getDoc(doc(asUser("alice"), "checkins/old")));
  });

  it("R-09 a user can check out their own check-in only", async () => {
    await seed("checkins/c1", checkinData("alice"));
    const checkout = { active: false, checkedOutAt: Timestamp.now() };
    await assertFails(updateDoc(doc(asUser("bob"), "checkins/c1"), checkout));
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "checkins/c1"), checkout),
    );
  });

  it("R-10 check-out cannot change other fields", async () => {
    await seed("checkins/c1", checkinData("alice"));
    await assertFails(
      updateDoc(doc(asUser("alice"), "checkins/c1"), {
        active: false,
        checkedOutAt: Timestamp.now(),
        playerCount: 9,
      }),
    );
  });

  it("R-11 no one can delete a check-in", async () => {
    await seed("checkins/c1", checkinData("alice"));
    await assertFails(deleteDoc(doc(asUser("alice"), "checkins/c1")));
  });
});

describe("activeCheckins", () => {
  it("R-12 a user can write and read only their own", async () => {
    await assertSucceeds(
      setDoc(
        doc(asUser("alice"), "activeCheckins/alice"),
        activeCheckinData("alice"),
      ),
    );
    await assertSucceeds(getDoc(doc(asUser("alice"), "activeCheckins/alice")));
    await assertFails(getDoc(doc(asUser("bob"), "activeCheckins/alice")));
    await assertFails(
      setDoc(
        doc(asUser("bob"), "activeCheckins/alice"),
        activeCheckinData("alice"),
      ),
    );
  });

  it("R-13 a user can delete their own", async () => {
    await seed("activeCheckins/alice", activeCheckinData("alice"));
    await assertSucceeds(
      deleteDoc(doc(asUser("alice"), "activeCheckins/alice")),
    );
  });
});

describe("courtStatus", () => {
  function reportBatch(
    db: Firestore,
    uid: string,
    courtId: string,
    checkedInCourt: string,
  ) {
    const batch = writeBatch(db);
    batch.set(
      doc(db, `activeCheckins/${uid}`),
      activeCheckinData(uid, checkedInCourt),
    );
    batch.set(doc(db, `courtStatus/${courtId}`), {
      playerCount: 2,
      reportedBy: uid,
      reportedAt: serverTimestamp(),
    });
    return batch.commit();
  }

  it("R-14 a report saves with a check-in at the same court", async () => {
    await assertSucceeds(
      reportBatch(asUser("alice"), "alice", "court-1", "court-1"),
    );
  });

  it("R-15 a report fails for a court you are not checked in at", async () => {
    await assertFails(
      reportBatch(asUser("alice"), "alice", "court-2", "court-1"),
    );
  });

  it("R-16 a report fails without a check-in", async () => {
    await assertFails(
      setDoc(doc(asUser("alice"), "courtStatus/court-1"), {
        playerCount: 2,
        reportedBy: "alice",
        reportedAt: serverTimestamp(),
      }),
    );
  });

  it("R-17 a report cannot claim another user or a client time", async () => {
    const db = asUser("alice");
    const wrongUser = writeBatch(db);
    wrongUser.set(doc(db, "activeCheckins/alice"), activeCheckinData("alice"));
    wrongUser.set(doc(db, "courtStatus/court-1"), {
      playerCount: 2,
      reportedBy: "bob",
      reportedAt: serverTimestamp(),
    });
    await assertFails(wrongUser.commit());

    const clientTime = writeBatch(db);
    clientTime.set(doc(db, "activeCheckins/alice"), activeCheckinData("alice"));
    clientTime.set(doc(db, "courtStatus/court-1"), {
      playerCount: 2,
      reportedBy: "alice",
      reportedAt: Timestamp.fromMillis(Date.now() + 3_600_000),
    });
    await assertFails(clientTime.commit());
  });

  it("R-18 signed-in users can read reports, signed-out users cannot", async () => {
    await seed("courtStatus/court-1", {
      playerCount: 2,
      reportedBy: "alice",
      reportedAt: Timestamp.now(),
    });
    await assertSucceeds(getDoc(doc(asUser("bob"), "courtStatus/court-1")));
    await assertFails(getDoc(doc(asGuest(), "courtStatus/court-1")));
  });

  it("R-19 no one can delete a report", async () => {
    await seed("courtStatus/court-1", {
      playerCount: 2,
      reportedBy: "alice",
      reportedAt: Timestamp.now(),
    });
    await assertFails(deleteDoc(doc(asUser("alice"), "courtStatus/court-1")));
  });
});

describe("matches: posting", () => {
  beforeEach(async () => {
    await seedOnboarded("alice", "bob");
  });

  it("R-20 a valid tennis game posts", async () => {
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "matches/m1"), matchData("alice")),
    );
  });

  it("R-21 a valid pickleball singles game posts", async () => {
    await assertSucceeds(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", {
          sport: "pickleball",
          format: "singles",
          spotsTotal: 1,
          skillLevel: 5,
        }),
      ),
    );
  });

  it("R-22 any skill level posts", async () => {
    await assertSucceeds(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { skillLevel: "any" }),
      ),
    );
  });

  it("R-23 skill must be on the sport's numeric scale", async () => {
    const db = asUser("alice");
    await assertFails(
      setDoc(
        doc(db, "matches/m1"),
        matchData("alice", { skillLevel: "beginner" }),
      ),
    );
    await assertFails(
      setDoc(
        doc(db, "matches/m2"),
        matchData("alice", { sport: "pickleball", skillLevel: 6 }),
      ),
    );
    await assertFails(
      setDoc(doc(db, "matches/m3"), matchData("alice", { skillLevel: 3.25 })),
    );
  });

  it("R-24 sport is required", async () => {
    const data: Record<string, unknown> = matchData("alice");
    delete data.sport;
    await assertFails(setDoc(doc(asUser("alice"), "matches/m1"), data));
  });

  it("R-25 spots must match the format", async () => {
    await assertFails(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { format: "singles", spotsTotal: 3 }),
      ),
    );
  });

  it("R-26 start time must be in the future", async () => {
    await assertFails(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { startAt: minutesFromNow(-5) }),
      ),
    );
  });

  it("R-27 you cannot post as someone else", async () => {
    await assertFails(
      setDoc(doc(asUser("alice"), "matches/m1"), matchData("bob")),
    );
  });

  it("R-28 host name must be 1 to 40 characters", async () => {
    const db = asUser("alice");
    await assertFails(
      setDoc(doc(db, "matches/m1"), matchData("alice", { hostName: "" })),
    );
    await assertFails(
      setDoc(
        doc(db, "matches/m2"),
        matchData("alice", { hostName: "x".repeat(41) }),
      ),
    );
  });

  it("R-29 a new game must start empty and open", async () => {
    await assertFails(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { playerUids: ["bob"], playerNames: ["Bob"] }),
      ),
    );
  });

  it("R-30 extra fields are rejected", async () => {
    await assertFails(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { notes: "hi" }),
      ),
    );
  });

  it("R-31 signed-out users cannot read games", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(getDoc(doc(asGuest(), "matches/m1")));
    await assertSucceeds(getDoc(doc(asUser("bob"), "matches/m1")));
  });
});

describe("matches: joining and leaving", () => {
  beforeEach(async () => {
    await seedOnboarded("alice", "bob", "cara", "dan", "eve");
  });

  it("R-32 another user can join", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertSucceeds(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-33 the last spot marks the game full", async () => {
    await seed(
      "matches/m1",
      matchData("alice", {
        playerUids: ["bob", "cara"],
        playerNames: ["Bob", "Cara"],
      }),
    );
    const db = asUser("dan");
    await assertFails(
      updateDoc(doc(db, "matches/m1"), {
        playerUids: ["bob", "cara", "dan"],
        playerNames: ["Bob", "Cara", "Dan"],
        status: "open",
      }),
    );
    await assertSucceeds(
      updateDoc(doc(db, "matches/m1"), {
        playerUids: ["bob", "cara", "dan"],
        playerNames: ["Bob", "Cara", "Dan"],
        status: "full",
      }),
    );
  });

  it("R-34 no one can join a full game", async () => {
    await seed(
      "matches/m1",
      matchData("alice", {
        playerUids: ["bob", "cara", "dan"],
        playerNames: ["Bob", "Cara", "Dan"],
        status: "full",
      }),
    );
    await assertFails(
      updateDoc(doc(asUser("eve"), "matches/m1"), {
        playerUids: ["bob", "cara", "dan", "eve"],
        playerNames: ["Bob", "Cara", "Dan", "Eve"],
        status: "full",
      }),
    );
  });

  it("R-35 the host cannot join their own game", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(
      updateDoc(doc(asUser("alice"), "matches/m1"), {
        playerUids: ["alice"],
        playerNames: ["Sam"],
        status: "open",
      }),
    );
  });

  it("R-36 a player cannot join twice", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob"], playerNames: ["Bob"] }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob", "bob"],
        playerNames: ["Bob", "Bob"],
        status: "open",
      }),
    );
  });

  it("R-37 you cannot add someone else", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["cara"],
        playerNames: ["Cara"],
        status: "open",
      }),
    );
  });

  it("R-38 a join needs a name", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: [""],
        status: "open",
      }),
    );
  });

  it("R-39 no one can join a game that has started", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { startAt: minutesFromNow(-1) }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-40 a player can leave and the game reopens", async () => {
    await seed(
      "matches/m1",
      matchData("alice", {
        playerUids: ["bob", "cara", "dan"],
        playerNames: ["Bob", "Cara", "Dan"],
        status: "full",
      }),
    );
    await assertSucceeds(
      updateDoc(doc(asUser("cara"), "matches/m1"), {
        playerUids: ["bob", "dan"],
        playerNames: ["Bob", "Dan"],
        status: "open",
      }),
    );
  });

  it("R-41 you cannot remove another player", async () => {
    await seed(
      "matches/m1",
      matchData("alice", {
        playerUids: ["bob", "cara"],
        playerNames: ["Bob", "Cara"],
      }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-42 you cannot leave a game you are not in", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob"], playerNames: ["Bob"] }),
    );
    await assertFails(
      updateDoc(doc(asUser("cara"), "matches/m1"), {
        playerUids: [],
        playerNames: [],
        status: "open",
      }),
    );
  });

  it("R-43 joining cannot change other fields", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
        skillLevel: 7,
      }),
    );
  });

  it("R-44 host can delete their own game", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertSucceeds(deleteDoc(doc(asUser("alice"), "matches/m1")));
  });

  it("R-60 non-host player cannot delete a game", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob"], playerNames: ["Bob"] }),
    );
    await assertFails(deleteDoc(doc(asUser("bob"), "matches/m1")));
  });

  it("R-61 unauthenticated user cannot delete a game", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(deleteDoc(doc(asGuest(), "matches/m1")));
  });

  it("R-62 removed player cannot join", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { removedUids: ["bob"] }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-63 host can hand off to the first player", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"] }),
    );
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "matches/m1"), {
        hostUid: "bob",
        hostName: "Bob",
        playerUids: ["cara"],
        playerNames: ["Cara"],
        status: "open",
      }),
    );
  });

  it("R-64 non-host cannot hand off", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"] }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        hostUid: "bob",
        hostName: "Bob",
        playerUids: ["cara"],
        playerNames: ["Cara"],
        status: "open",
      }),
    );
  });

  it("R-65 host handoff must target the first player", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"] }),
    );
    await assertFails(
      updateDoc(doc(asUser("alice"), "matches/m1"), {
        hostUid: "cara",
        hostName: "Cara",
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-66 host can remove a player (adds to removedUids)", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob"], playerNames: ["Bob"], removedUids: [] }),
    );
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "matches/m1"), {
        playerUids: [],
        playerNames: [],
        removedUids: ["bob"],
        status: "open",
      }),
    );
  });

  it("R-66b host cannot add a different player to removedUids than the one removed from playerUids", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"], removedUids: [] }),
    );
    await assertFails(
      updateDoc(doc(asUser("alice"), "matches/m1"), {
        playerUids: ["cara"],
        playerNames: ["Cara"],
        removedUids: ["dan"],
        status: "open",
      }),
    );
  });

  it("R-67 non-host cannot remove a player via removedUids", async () => {
    await seed(
      "matches/m1",
      matchData("alice", { playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"], removedUids: [] }),
    );
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        removedUids: ["cara"],
        status: "open",
      }),
    );
  });

  it("R-68 match can be created with empty removedUids field", async () => {
    await assertSucceeds(
      setDoc(
        doc(asUser("alice"), "matches/m1"),
        matchData("alice", { removedUids: [] }),
      ),
    );
  });
});

describe("alerts", () => {
  async function seedAlert(id: string, recipientUid: string, read = false) {
    await seed(`alerts/${id}`, {
      recipientUid,
      type: "new_game",
      gameId: "m1",
      read,
      createdAt: Timestamp.now(),
    });
  }

  it("R-69 recipient can mark their own alert as read", async () => {
    await seedAlert("a1", "alice");
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "alerts/a1"), { read: true }),
    );
  });

  it("R-70 non-recipient cannot update an alert", async () => {
    await seedAlert("a1", "alice");
    await assertFails(
      updateDoc(doc(asUser("bob"), "alerts/a1"), { read: true }),
    );
  });

  it("R-71 recipient cannot change fields other than read", async () => {
    await seedAlert("a1", "alice");
    await assertFails(
      updateDoc(doc(asUser("alice"), "alerts/a1"), { read: true, type: "game_reminder" }),
    );
  });
});

describe("events", () => {
  beforeEach(async () => {
    await seedOnboarded("alice", "bob");
  });

  const valid: Array<[string, Record<string, unknown>]> = [
    [
      "check_in",
      {
        courtId: "court-1",
        playerCount: 3,
        scheduledArrivalAt: Timestamp.now(),
        durationMinutes: 60,
        timeToCheckIn: 1200,
        distance: null,
      },
    ],
    ["check_out", { courtId: "court-1", timeToCheckIn: 1200, distance: 40 }],
    ["checkin_feedback", { answer: "privacy" }],
    [
      "match_posted",
      {
        courtId: "court-1",
        matchId: "m1",
        sport: "tennis",
        format: "doubles",
        skillLevel: 4,
        spotsTotal: 3,
        startAt: Timestamp.now(),
      },
    ],
    [
      "match_joined",
      {
        courtId: "court-1",
        matchId: "m1",
        minutesToJoin: 12,
        joinSource: "browsing",
        homeScreen: false,
        startAt: Timestamp.now(),
      },
    ],
    ["notification_opened", { source: "push", courtId: "court-1" }],
    ["notification_opened", { source: "banner", courtId: "court-1" }],
    ["notification_opened", { source: "inbox", courtId: "court-1" }],
    ["trust_rating", { courtId: "court-1", rating: 4, liveCount: 2 }],
    ["trust_skipped", { courtId: "court-1", liveCount: 2 }],
    ["court_viewed", { courtId: "court-1", reportedCount: 3 }],
    ["feedback_skipped", {}],
    ["count_updated", { courtId: "court-1", playerCount: 2 }],
    ["still_here_yes", { courtId: "court-1", playerCount: 2 }],
    ["still_here_skipped", { courtId: "court-1" }],
    [
      "auto_checkin_changed",
      {
        wasOn: true,
        isOn: false,
        source: "settings",
        cause: "user",
        variant: "auto_on",
      },
    ],
    [
      "auto_checkin_changed",
      {
        wasOn: true,
        isOn: false,
        source: "onboarding",
        cause: "location_off",
        variant: null,
      },
    ],
    ["confirm_yes", { courtId: "court-1" }],
    ["confirm_no", { courtId: "court-1" }],
    ["permission_location", { granted: true }],
    ["permission_notifications", { granted: false }],
    ["game_left", { courtId: "court-1", matchId: "m1" }],
    ["game_deleted", { courtId: "court-1", matchId: "m1" }],
    ["host_changed", { courtId: "court-1", matchId: "m1" }],
    ["player_removed", { courtId: "court-1", matchId: "m1" }],
  ];

  for (const [name, fields] of valid) {
    it(`R-45 ${name} is allowed`, async () => {
      await assertSucceeds(
        addDoc(
          collection(asUser("alice"), "events"),
          eventData("alice", name, fields),
        ),
      );
    });
  }

  it("R-46 unknown events are rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "page_view", {}),
      ),
    );
  });

  it("R-47 events cannot be logged for another user", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("bob", "checkin_feedback", { answer: "forgot" }),
      ),
    );
  });

  it("R-48 bad values are rejected", async () => {
    const db = asUser("alice");
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "checkin_feedback", { answer: "other" }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "trust_rating", {
          courtId: "court-1",
          rating: 6,
          liveCount: 2,
        }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "match_posted", {
          courtId: "court-1",
          matchId: "m1",
          sport: "tennis",
          format: "doubles",
          skillLevel: "advanced",
          spotsTotal: 3,
        }),
      ),
    );
  });

  it("R-48b check_out with null timeToCheckIn is denied (legacy checkin guard)", async () => {
    await seed("users/alice", { firstName: "Alice" });
    await assertFails(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "check_out", { courtId: "court-1", timeToCheckIn: null, distance: 40 }),
      ),
    );
  });

  it("R-49 no one can read events", async () => {
    await seed(
      "events/e1",
      eventData("alice", "checkin_feedback", { answer: "forgot" }),
    );
    await assertFails(getDoc(doc(asUser("alice"), "events/e1")));
  });

  it("R-50 a court view without a recent report is allowed", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "court_viewed", {
          courtId: "court-1",
          reportedCount: null,
        }),
      ),
    );
  });

  it("R-51 new events reject bad values", async () => {
    const db = asUser("alice");
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "court_viewed", {
          courtId: "court-1",
          reportedCount: "3",
        }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "court_viewed", { reportedCount: 3 }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "trust_skipped", { courtId: "court-1" }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "count_updated", { courtId: "court-1" }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "count_updated", {
          courtId: "court-1",
          playerCount: 3.5,
        }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "still_here_yes", { courtId: "court-1" }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "still_here_skipped", {}),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "match_joined", {
          courtId: "court-1",
          matchId: "m1",
          minutesToJoin: 12,
          joinSource: "browsing",
        }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "match_joined", {
          courtId: "court-1",
          matchId: "m1",
          minutesToJoin: 12,
          homeScreen: false,
        }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "notification_opened", { source: "other", courtId: "court-1" }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "notification_opened", { source: "push" }),
      ),
    );
  });

  it("R-52 auto_checkin_changed must be a real change from the app's screens", async () => {
    const good = {
      wasOn: false,
      isOn: true,
      source: "settings",
      cause: "user",
      variant: "auto_off",
    };
    const bad: Array<Record<string, unknown>> = [
      { ...good, isOn: false },
      { ...good, wasOn: "yes" },
      { ...good, source: "dashboard" },
      { ...good, cause: "admin" },
      { ...good, variant: "auto_maybe" },
    ];
    for (const fields of bad) {
      await assertFails(
        addDoc(
          collection(asUser("alice"), "events"),
          eventData("alice", "auto_checkin_changed", fields),
        ),
      );
    }
  });
});

describe("users", () => {
  const profile = {
    firstName: "Sam",
    lastName: "Test",
    sports: ["tennis"],
    skillLevels: { tennis: 3.5 },
  };

  it("R-40 a user can write their own profile", async () => {
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "users/alice"), profile),
    );
  });

  it("R-41 a user can read their own profile", async () => {
    await seed("users/alice", profile);
    await assertSucceeds(getDoc(doc(asUser("alice"), "users/alice")));
  });

  it("R-42 a user cannot read another user's profile", async () => {
    await seed("users/alice", profile);
    await assertFails(getDoc(doc(asUser("bob"), "users/alice")));
  });

  it("R-43 a user cannot write to another user's profile", async () => {
    await assertFails(
      setDoc(doc(asUser("bob"), "users/alice"), profile),
    );
  });

  it("R-44 an unauthenticated user cannot read or write profiles", async () => {
    await seed("users/alice", profile);
    await assertFails(getDoc(doc(asGuest(), "users/alice")));
    await assertFails(setDoc(doc(asGuest(), "users/alice"), profile));
  });

  it("R-44b a team member can read another user's profile but cannot overwrite it", async () => {
    await seed("config/teamAccounts", { uids: ["admin"] });
    await seed("users/alice", profile);
    await assertSucceeds(getDoc(doc(asUser("admin"), "users/alice")));
    await assertSucceeds(getDocs(collection(asUser("admin"), "users")));
    await assertFails(getDocs(collection(asUser("bob"), "users")));
    await assertFails(setDoc(doc(asUser("admin"), "users/alice"), { ...profile, firstName: "Edited" }));
    await assertFails(updateDoc(doc(asUser("admin"), "users/alice"), { firstName: "Edited" }));
    await assertFails(deleteDoc(doc(asUser("admin"), "users/alice")));
  });

});

describe("users/fcmTokens", () => {
  const tokenDoc = { token: "tok-123", createdAt: serverTimestamp() };

  it("R-44a a user can save their own FCM token", async () => {
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "users/alice/fcmTokens/tok-123"), tokenDoc),
    );
  });

  it("R-44b a user can read and delete their own FCM token", async () => {
    await seed("users/alice/fcmTokens/tok-123", {
      token: "tok-123",
      createdAt: Timestamp.now(),
    });
    await assertSucceeds(
      getDoc(doc(asUser("alice"), "users/alice/fcmTokens/tok-123")),
    );
    await assertSucceeds(
      deleteDoc(doc(asUser("alice"), "users/alice/fcmTokens/tok-123")),
    );
  });

  it("R-44c a user cannot touch another user's FCM tokens", async () => {
    await seed("users/alice/fcmTokens/tok-123", {
      token: "tok-123",
      createdAt: Timestamp.now(),
    });
    await assertFails(
      setDoc(doc(asUser("bob"), "users/alice/fcmTokens/tok-9"), tokenDoc),
    );
    await assertFails(
      getDoc(doc(asUser("bob"), "users/alice/fcmTokens/tok-123")),
    );
    await assertFails(
      deleteDoc(doc(asUser("bob"), "users/alice/fcmTokens/tok-123")),
    );
  });

  it("R-44d a token doc rejects extra fields and empty token", async () => {
    await assertFails(
      setDoc(doc(asUser("alice"), "users/alice/fcmTokens/tok-123"), {
        token: "tok-123",
        createdAt: serverTimestamp(),
        platform: "web",
      }),
    );
    await assertFails(
      setDoc(doc(asUser("alice"), "users/alice/fcmTokens/empty"), {
        token: "",
        createdAt: serverTimestamp(),
      }),
    );
  });
});

describe("users: write-once check-in variant (SAC-50)", () => {
  const profile = {
    firstName: "Sam",
    lastName: "Test",
    sports: ["tennis"],
    skillLevels: { tennis: 3.5 },
  };

  it("R-53 a user can be given a variant once, on create or when they have none", async () => {
    await assertSucceeds(
      setDoc(doc(asUser("alice"), "users/alice"), {
        ...profile,
        checkinVariant: "auto_on",
      }),
    );
    await seed("users/bob", profile);
    await assertSucceeds(
      setDoc(
        doc(asUser("bob"), "users/bob"),
        { checkinVariant: "auto_off" },
        { merge: true },
      ),
    );
  });

  it("R-54 a variant cannot be changed once set", async () => {
    await seed("users/alice", { ...profile, checkinVariant: "auto_on" });
    await assertFails(
      setDoc(
        doc(asUser("alice"), "users/alice"),
        { checkinVariant: "auto_off" },
        { merge: true },
      ),
    );
    await assertFails(
      updateDoc(doc(asUser("alice"), "users/alice"), {
        checkinVariant: "auto_off",
      }),
    );
  });

  it("R-55 a variant cannot be removed or overwritten away", async () => {
    await seed("users/alice", { ...profile, checkinVariant: "auto_on" });
    await assertFails(setDoc(doc(asUser("alice"), "users/alice"), profile));
    await assertFails(
      updateDoc(doc(asUser("alice"), "users/alice"), {
        checkinVariant: deleteField(),
      }),
    );
  });

  it("R-56 only auto_on and auto_off are valid variants", async () => {
    await assertFails(
      setDoc(doc(asUser("alice"), "users/alice"), {
        ...profile,
        checkinVariant: "auto_maybe",
      }),
    );
    await seed("users/bob", profile);
    await assertFails(
      setDoc(
        doc(asUser("bob"), "users/bob"),
        { checkinVariant: "both" },
        { merge: true },
      ),
    );
  });

  it("R-57 other profile fields still save after a variant is set", async () => {
    await seed("users/alice", { ...profile, checkinVariant: "auto_on" });
    await assertSucceeds(
      setDoc(
        doc(asUser("alice"), "users/alice"),
        { firstName: "Samuel", autoCheckin: true },
        { merge: true },
      ),
    );
  });

  it("R-58 a profile document cannot be deleted, so a variant cannot be re-rolled", async () => {
    await seed("users/alice", { ...profile, checkinVariant: "auto_on" });
    await assertFails(deleteDoc(doc(asUser("alice"), "users/alice")));
  });

  it("R-59 a user cannot set a variant on someone else's profile", async () => {
    await seed("users/alice", profile);
    await assertFails(
      setDoc(
        doc(asUser("bob"), "users/alice"),
        { checkinVariant: "auto_on" },
        { merge: true },
      ),
    );
  });
});

function chatData(overrides: Record<string, unknown> = {}) {
  return {
    matchId: "m1",
    courtId: "court-1",
    courtName: "City Park",
    format: "doubles",
    sport: "tennis",
    startAt: minutesFromNow(60),
    hostUid: "alice",
    hostName: "Alice",
    playerUids: ["bob"],
    playerNames: ["Bob"],
    memberUids: ["alice", "bob"],
    lastMessage: null,
    lastSenderName: null,
    lastSenderUid: null,
    lastMessageAt: null,
    readAt: {},
    createdAt: Timestamp.now(),
    ...overrides,
  };
}

function messageData(senderUid: string, overrides: Record<string, unknown> = {}) {
  return {
    text: "Hello",
    senderUid,
    senderName: "Alice",
    createdAt: Timestamp.now(),
    ...overrides,
  };
}

describe("chats", () => {
  it("R-72 the host and a player can read their own chat", async () => {
    await seed("chats/m1", chatData());
    await assertSucceeds(getDoc(doc(asUser("alice"), "chats/m1")));
    await assertSucceeds(getDoc(doc(asUser("bob"), "chats/m1")));
  });

  it("R-73 a non-player cannot read a chat", async () => {
    await seed("chats/m1", chatData());
    await assertFails(getDoc(doc(asUser("carol"), "chats/m1")));
  });

  it("R-74 no one can create a chat directly", async () => {
    await assertFails(setDoc(doc(asUser("alice"), "chats/m1"), chatData()));
  });

  it("R-75 no one can delete a chat directly", async () => {
    await seed("chats/m1", chatData());
    await assertFails(deleteDoc(doc(asUser("alice"), "chats/m1")));
  });

  it("R-76 a player can mark their own readAt", async () => {
    await seed("chats/m1", chatData());
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "chats/m1"), { "readAt.alice": Timestamp.now() }),
    );
  });

  it("R-77 a player cannot update other chat fields", async () => {
    await seed("chats/m1", chatData());
    await assertFails(
      updateDoc(doc(asUser("alice"), "chats/m1"), { lastMessage: "hi" }),
    );
  });

  it("R-78 a player can read messages in their chat", async () => {
    await seed("chats/m1", chatData());
    await seed("chats/m1/messages/msg1", messageData("alice"));
    await assertSucceeds(getDoc(doc(asUser("bob"), "chats/m1/messages/msg1")));
  });

  it("R-79 a non-player cannot read messages", async () => {
    await seed("chats/m1", chatData());
    await seed("chats/m1/messages/msg1", messageData("alice"));
    await assertFails(getDoc(doc(asUser("carol"), "chats/m1/messages/msg1")));
  });

  it("R-80 a player can send a valid message", async () => {
    await seed("chats/m1", chatData());
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "chats/m1/messages"), messageData("alice")),
    );
  });

  it("R-81 a player cannot send a message as someone else", async () => {
    await seed("chats/m1", chatData());
    await assertFails(
      addDoc(collection(asUser("alice"), "chats/m1/messages"), messageData("carol")),
    );
  });

  it("R-82 no one can update or delete a message", async () => {
    await seed("chats/m1", chatData());
    await seed("chats/m1/messages/msg1", messageData("alice"));
    await assertFails(
      updateDoc(doc(asUser("alice"), "chats/m1/messages/msg1"), { text: "edited" }),
    );
    await assertFails(deleteDoc(doc(asUser("alice"), "chats/m1/messages/msg1")));
  });

  it("R-131 the host can send and read messages in their own chat", async () => {
    await seed("chats/m1", chatData());
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "chats/m1/messages"), messageData("alice")),
    );
    await seed("chats/m1/messages/msg1", messageData("bob", { senderName: "Bob" }));
    await assertSucceeds(getDoc(doc(asUser("alice"), "chats/m1/messages/msg1")));
  });

  it("R-132 the host can mark their own readAt", async () => {
    await seed("chats/m1", chatData());
    await assertSucceeds(
      updateDoc(doc(asUser("alice"), "chats/m1"), { "readAt.alice": Timestamp.now() }),
    );
  });

  it("R-133 a removed or left player loses chat and message access", async () => {
    await seed("chats/m1", chatData({ playerUids: [], memberUids: ["alice"] }));
    await seed("chats/m1/messages/msg1", messageData("alice"));
    await assertFails(getDoc(doc(asUser("bob"), "chats/m1")));
    await assertFails(getDoc(doc(asUser("bob"), "chats/m1/messages/msg1")));
    await assertFails(
      addDoc(collection(asUser("bob"), "chats/m1/messages"), messageData("bob", { senderName: "Bob" })),
    );
  });

  it("R-134 a new host after handoff keeps chat access", async () => {
    await seed(
      "chats/m1",
      chatData({ hostUid: "bob", hostName: "Bob", playerUids: [], memberUids: ["bob"] }),
    );
    await assertSucceeds(getDoc(doc(asUser("bob"), "chats/m1")));
    await assertFails(getDoc(doc(asUser("alice"), "chats/m1")));
  });
});

describe("anonymous users are blocked", () => {
  it("R-anon-01 anonymous user cannot read checkins", async () => {
    await seed("checkins/c1", checkinData("alice"));
    await assertFails(getDoc(doc(asAnonymous(), "checkins/c1")));
  });

  it("R-anon-02 anonymous user cannot create a checkin", async () => {
    await assertFails(
      addDoc(collection(asAnonymous(), "checkins"), checkinData("anon-uid")),
    );
  });

  it("R-anon-03 anonymous user cannot read or write activeCheckins", async () => {
    await assertFails(
      getDoc(doc(asAnonymous(), "activeCheckins/anon-uid")),
    );
    await assertFails(
      setDoc(
        doc(asAnonymous(), "activeCheckins/anon-uid"),
        activeCheckinData("anon-uid"),
      ),
    );
  });

  it("R-anon-04 anonymous user cannot read courtStatus", async () => {
    await seed("courtStatus/court-1", { playerCount: 2, reportedBy: "alice", reportedAt: minutesFromNow(0) });
    await assertFails(getDoc(doc(asAnonymous(), "courtStatus/court-1")));
  });

  it("R-anon-05 anonymous user cannot read matches", async () => {
    await seed("matches/m1", matchData("alice"));
    await assertFails(getDoc(doc(asAnonymous(), "matches/m1")));
  });

  it("R-anon-06 anonymous user cannot create a match", async () => {
    await assertFails(
      addDoc(collection(asAnonymous(), "matches"), matchData("anon-uid")),
    );
  });

  it("R-anon-07 anonymous user cannot create an event", async () => {
    await assertFails(
      addDoc(
        collection(asAnonymous(), "events"),
        eventData("anon-uid", "court_viewed", { courtId: "court-1", reportedCount: null }),
      ),
    );
  });

  it("R-anon-08 anonymous user cannot read or write profiles", async () => {
    const profile = { firstName: "Sam", lastName: "Test", sports: ["tennis"], skillLevels: { tennis: 3.5 } };
    await assertFails(getDoc(doc(asAnonymous(), "users/anon-uid")));
    await assertFails(setDoc(doc(asAnonymous(), "users/anon-uid"), profile));
  });
});

describe("config/teamAccounts", () => {
  it("R-83 authenticated user can read teamAccounts", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await assertSucceeds(getDoc(doc(asUser("alice"), "config/teamAccounts")));
  });

  it("R-84 unauthenticated user cannot read teamAccounts", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await assertFails(getDoc(doc(asGuest(), "config/teamAccounts")));
  });

  it("R-85 player cannot write teamAccounts", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await assertFails(setDoc(doc(asUser("bob"), "config/teamAccounts"), { uids: ["alice", "bob"] }));
    await assertFails(updateDoc(doc(asUser("bob"), "config/teamAccounts"), { uids: ["alice", "bob"] }));
  });

  it("R-85b team member can add or remove another uid in teamAccounts", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await assertSucceeds(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: ["alice", "bob"] }));
    await assertSucceeds(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: ["alice"] }));
  });

  it("R-85c team member cannot remove themselves, write extra fields, write non-list uids, or delete teamAccounts", async () => {
    await seed("config/teamAccounts", { uids: ["alice", "bob"] });
    await assertFails(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: ["bob"] }));
    await assertFails(setDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: ["bob"] }));
    await assertFails(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: [] }));
    await assertFails(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: ["alice"], extra: true }));
    await assertFails(updateDoc(doc(asUser("alice"), "config/teamAccounts"), { uids: "alice" }));
    await assertFails(deleteDoc(doc(asUser("alice"), "config/teamAccounts")));
    await assertFails(updateDoc(doc(asGuest(), "config/teamAccounts"), { uids: ["alice"] }));
  });
});

describe("inPersonCounts", () => {
  beforeEach(async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
  });

  it("R-86 team member can create a valid real count", async () => {
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "inPersonCounts"), {
        courtId: "court-1",
        uid: "alice",
        playerCount: 5,
        recordedAt: minutesFromNow(0),
      }),
    );
  });

  it("R-87 team member can read inPersonCounts", async () => {
    await seed("inPersonCounts/count-1", { courtId: "court-1", uid: "alice", playerCount: 5, recordedAt: minutesFromNow(0) });
    await assertSucceeds(getDoc(doc(asUser("alice"), "inPersonCounts/count-1")));
  });

  it("R-88 non-team member cannot create a real count", async () => {
    await assertFails(
      addDoc(collection(asUser("bob"), "inPersonCounts"), {
        courtId: "court-1",
        uid: "bob",
        playerCount: 5,
        recordedAt: minutesFromNow(0),
      }),
    );
  });

  it("R-89 non-team member cannot read inPersonCounts", async () => {
    await seed("inPersonCounts/count-1", { courtId: "court-1", uid: "alice", playerCount: 5, recordedAt: minutesFromNow(0) });
    await assertFails(getDoc(doc(asUser("bob"), "inPersonCounts/count-1")));
  });

  it("R-90 team member cannot spoof uid", async () => {
    await assertFails(
      addDoc(collection(asUser("alice"), "inPersonCounts"), {
        courtId: "court-1",
        uid: "bob",
        playerCount: 5,
        recordedAt: minutesFromNow(0),
      }),
    );
  });

  it("R-91 playerCount must be a valid range min", async () => {
    await assertFails(
      addDoc(collection(asUser("alice"), "inPersonCounts"), {
        courtId: "court-1",
        uid: "alice",
        playerCount: 3,
        recordedAt: minutesFromNow(0),
      }),
    );
  });

  it("R-92 extra fields are rejected", async () => {
    await assertFails(
      addDoc(collection(asUser("alice"), "inPersonCounts"), {
        courtId: "court-1",
        uid: "alice",
        playerCount: 5,
        recordedAt: minutesFromNow(0),
        extra: "bad",
      }),
    );
  });

  it("R-93 no one can update or delete a real count", async () => {
    await seed("inPersonCounts/count-1", { courtId: "court-1", uid: "alice", playerCount: 5, recordedAt: minutesFromNow(0) });
    await assertFails(updateDoc(doc(asUser("alice"), "inPersonCounts/count-1"), { playerCount: 2 }));
    await assertFails(deleteDoc(doc(asUser("alice"), "inPersonCounts/count-1")));
  });
});

describe("in_person_count event", () => {
  beforeEach(async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await seedOnboarded("alice");
  });

  it("R-94 team member can log in_person_count with int appPlayerCount", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "in_person_count", {
          courtId: "court-1",
          playerCount: 5,
          appPlayerCount: 3,
        }),
      ),
    );
  });

  it("R-95 team member can log in_person_count with null appPlayerCount", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "in_person_count", {
          courtId: "court-1",
          playerCount: 5,
          appPlayerCount: null,
        }),
      ),
    );
  });

  it("validates optional visit attribution", async () => {
    const events = collection(asUser("alice"), "events");
    const base = eventData("alice", "in_person_count", { courtId: "court-1", playerCount: 5, appPlayerCount: 2 });
    await assertSucceeds(addDoc(events, { ...base, variant: "auto_off" }));
    await assertFails(addDoc(events, { ...base, variant: "unknown" }));
  });

  it("R-96 non-team-member cannot log in_person_count", async () => {
    await assertFails(
      addDoc(
        collection(asUser("bob"), "events"),
        eventData("bob", "in_person_count", {
          courtId: "court-1",
          playerCount: 5,
          appPlayerCount: null,
        }),
      ),
    );
  });

  it("R-97 in_person_count requires courtId string and playerCount int", async () => {
    const db = asUser("alice");
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "in_person_count", { playerCount: 5, appPlayerCount: null }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "in_person_count", { courtId: "court-1", appPlayerCount: null }),
      ),
    );
    await assertFails(
      addDoc(
        collection(db, "events"),
        eventData("alice", "in_person_count", { courtId: "court-1", playerCount: 3.5, appPlayerCount: null }),
      ),
    );
  });

  it("R-98 appPlayerCount must be int or null not a string", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "in_person_count", {
          courtId: "court-1",
          playerCount: 5,
          appPlayerCount: "3",
        }),
      ),
    );
  });
});

describe("config/flags", () => {
  it("R-99 authenticated user can read flags", async () => {
    await seed("config/flags", { autoCheckin: true, gameChat: false });
    await assertSucceeds(getDoc(doc(asUser("alice"), "config/flags")));
  });

  it("R-100 unauthenticated user cannot read flags", async () => {
    await seed("config/flags", { autoCheckin: true });
    await assertFails(getDoc(doc(asGuest(), "config/flags")));
  });

  it("R-101 no one can write flags via client", async () => {
    await assertFails(setDoc(doc(asUser("alice"), "config/flags"), { autoCheckin: false }));
  });
});

describe("clientErrors", () => {
  function clientErrorData(
    uid: string | null,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      type: "unexpected",
      screen: "/courts",
      device: "iPhone",
      browser: "Safari",
      appVersion: "0.0.1",
      code: "Error",
      message: "something broke",
      uid,
      createdAt: Timestamp.now(),
      ...overrides,
    };
  }

  it("R-102 owner can create their own entry", async () => {
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "clientErrors"), clientErrorData("alice")),
    );
  });

  it("R-103 signed-out sign_in_failed with null uid is allowed", async () => {
    await assertSucceeds(
      addDoc(
        collection(asGuest(), "clientErrors"),
        clientErrorData(null, { type: "sign_in_failed" }),
      ),
    );
  });

  it("R-104 signed-out non sign_in_failed type is denied", async () => {
    await assertFails(
      addDoc(
        collection(asGuest(), "clientErrors"),
        clientErrorData(null, { type: "unexpected" }),
      ),
    );
  });

  it("R-105 signed-out sign_in_failed with a non-null uid is denied", async () => {
    await assertFails(
      addDoc(
        collection(asGuest(), "clientErrors"),
        clientErrorData("alice", { type: "sign_in_failed" }),
      ),
    );
  });

  it("R-106 signed-in player cannot create an entry for another uid", async () => {
    await assertFails(
      addDoc(collection(asUser("alice"), "clientErrors"), clientErrorData("bob")),
    );
  });

  it("R-107 signed-in player cannot create a null-uid entry", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData(null, { type: "sign_in_failed" }),
      ),
    );
  });

  it("R-108 an unknown type is denied", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { type: "boom" }),
      ),
    );
  });

  it("R-109 extra fields are rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { latitude: 33.78 }),
      ),
    );
  });

  it("R-110 a missing field is rejected", async () => {
    const data = clientErrorData("alice") as Record<string, unknown>;
    delete data.screen;
    await assertFails(
      addDoc(collection(asUser("alice"), "clientErrors"), data),
    );
  });

  it("R-111 an oversized message is rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { message: "x".repeat(1001) }),
      ),
    );
  });

  it("R-112 an oversized code is rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { code: "x".repeat(201) }),
      ),
    );
  });

  it("R-121 an oversized screen is rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { screen: "x".repeat(201) }),
      ),
    );
  });

  it("R-122 an oversized uid is rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("x".repeat(201)), "clientErrors"),
        clientErrorData("x".repeat(201)),
      ),
    );
  });

  it("R-119 a message at the cap is allowed", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { message: "x".repeat(1000) }),
      ),
    );
  });

  it("R-120 a string field at the cap is allowed", async () => {
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { code: "x".repeat(200) }),
      ),
    );
  });

  it("R-113 a non-timestamp createdAt is rejected", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "clientErrors"),
        clientErrorData("alice", { createdAt: Date.now() }),
      ),
    );
  });

  it("R-114 anonymous users cannot create an entry", async () => {
    await assertFails(
      addDoc(
        collection(asAnonymous(), "clientErrors"),
        clientErrorData(null, { type: "sign_in_failed" }),
      ),
    );
  });

  it("R-115 clients cannot update an entry", async () => {
    await seed("clientErrors/err-1", clientErrorData("alice"));
    await assertFails(
      updateDoc(doc(asUser("alice"), "clientErrors/err-1"), { message: "changed" }),
    );
  });

  it("R-116 clients cannot delete an entry", async () => {
    await seed("clientErrors/err-1", clientErrorData("alice"));
    await assertFails(deleteDoc(doc(asUser("alice"), "clientErrors/err-1")));
  });

  it("R-117 team members can read entries", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await seed("clientErrors/err-1", clientErrorData("bob"));
    await assertSucceeds(getDoc(doc(asUser("alice"), "clientErrors/err-1")));
  });

  it("R-118 non-team players cannot read entries", async () => {
    await seed("config/teamAccounts", { uids: ["alice"] });
    await seed("clientErrors/err-1", clientErrorData("bob"));
    await assertFails(getDoc(doc(asUser("bob"), "clientErrors/err-1")));
  });
});

describe("onboarding gate (F1)", () => {
  function unfinishedProfile(overrides: Record<string, unknown> = {}) {
    return {
      firstName: "Test",
      lastName: "User",
      sports: ["tennis"],
      skillLevels: { tennis: 3.5 },
      ...overrides,
    };
  }

  it("R-123 an event cannot be created without a users doc", async () => {
    await assertFails(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "feedback_skipped", {}),
      ),
    );
  });

  it("R-124 an event is allowed once a profile exists, even before onboarding is done", async () => {
    await seed("users/alice", unfinishedProfile());
    await assertSucceeds(
      addDoc(
        collection(asUser("alice"), "events"),
        eventData("alice", "feedback_skipped", {}),
      ),
    );
  });

  it("R-125 a check-in is denied until onboarding is done", async () => {
    await seed("users/alice", unfinishedProfile({ locationEnabled: true }));
    await assertFails(
      addDoc(collection(asUser("alice"), "checkins"), checkinData("alice")),
    );
  });

  it("R-126 a check-in is allowed once onboarding is done", async () => {
    await seed(
      "users/alice",
      unfinishedProfile({ locationEnabled: true, onboardingDone: true }),
    );
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "checkins"), checkinData("alice")),
    );
  });

  it("R-127 posting a game is denied until onboarding is done", async () => {
    await seed("users/alice", unfinishedProfile());
    await assertFails(
      addDoc(collection(asUser("alice"), "matches"), matchData("alice")),
    );
  });

  it("R-128 posting a game is allowed once onboarding is done", async () => {
    await seed("users/alice", unfinishedProfile({ onboardingDone: true }));
    await assertSucceeds(
      addDoc(collection(asUser("alice"), "matches"), matchData("alice")),
    );
  });

  it("R-129 joining a game is denied until the joiner's onboarding is done", async () => {
    await seed("users/bob", unfinishedProfile());
    await seed("matches/m1", matchData("alice"));
    await assertFails(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });

  it("R-130 joining a game is allowed once the joiner's onboarding is done", async () => {
    await seed("users/bob", unfinishedProfile({ onboardingDone: true }));
    await seed("matches/m1", matchData("alice"));
    await assertSucceeds(
      updateDoc(doc(asUser("bob"), "matches/m1"), {
        playerUids: ["bob"],
        playerNames: ["Bob"],
        status: "open",
      }),
    );
  });
});

describe("admin dashboard access (G1)", () => {
  async function seedAdmin(uid: string) {
    await seed("config/teamAccounts", { uids: [uid] });
  }

  async function seedCheckInEvent() {
    await seedOnboarded("player");
    await assertSucceeds(setDoc(doc(asUser("player"), "events/e1"), {
      uid: "player",
      eventName: "check_in",
      timestamp: serverTimestamp(),
      courtId: "court-1",
      playerCount: 3,
      scheduledArrivalAt: Timestamp.now(),
      durationMinutes: 60,
      timeToCheckIn: 1200,
      distance: null,
    }));
  }

  it("R-135 admin can read any user doc", async () => {
    await seedAdmin("admin");
    await seed("users/other", { firstName: "Other" });
    await assertSucceeds(getDoc(doc(asUser("admin"), "users/other")));
    const users = await assertSucceeds(getDocs(collection(asUser("admin"), "users")));
    expect(users.docs.map(({ id }) => id)).toEqual(["other"]);
  });

  it("R-136 player cannot read another user doc", async () => {
    await seedAdmin("admin");
    await seed("users/other", { firstName: "Other" });
    await assertFails(getDoc(doc(asUser("player"), "users/other")));
    await assertFails(getDocs(collection(asUser("player"), "users")));
  });

  it("R-137 admin can read events", async () => {
    await seedAdmin("admin");
    await seedCheckInEvent();
    await assertSucceeds(getDoc(doc(asUser("admin"), "events/e1")));
    const events = await assertSucceeds(getDocs(collection(asUser("admin"), "events")));
    expect(events.docs.map(({ id }) => id)).toEqual(["e1"]);
  });

  it("R-138 player cannot read events", async () => {
    await seedCheckInEvent();
    await assertFails(getDoc(doc(asUser("player"), "events/e1")));
    await assertFails(getDocs(collection(asUser("player"), "events")));
  });

  it("R-139 only an admin can update the existing team account list", async () => {
    await seedAdmin("admin");
    const path = "config/teamAccounts";
    const uids = ["admin", "new-member"];
    await assertFails(updateDoc(doc(asUser("player"), path), { uids }));
    const adminDoc = doc(asUser("admin"), path);
    await assertFails(updateDoc(adminDoc, { uids: "admin" }));
    await assertFails(updateDoc(adminDoc, { uids: deleteField() }));
    await assertFails(deleteDoc(adminDoc));
    await assertSucceeds(updateDoc(adminDoc, { uids }));
    expect((await getDoc(adminDoc)).data()).toEqual({ uids });
  });

  it("R-140 admin cannot change an existing flag", async () => {
    await seedAdmin("admin");
    const path = "config/flags";
    const flags = doc(asUser("admin"), path);
    await assertFails(setDoc(flags, { someFlag: true }));
    expect((await getDoc(flags)).exists()).toBe(false);
    await seed(path, { someFlag: false });
    await assertFails(deleteDoc(flags));
    await assertFails(updateDoc(flags, { someFlag: true }));
    expect((await getDoc(flags)).data()).toEqual({ someFlag: false });
  });

  it("R-141 only an admin can update an existing court", async () => {
    await seedAdmin("admin");
    const path = "courts/court-1";
    const court = {
      name: "Piedmont Park",
      address: "400 Park Drive NE",
      latitude: 33.7851,
      longitude: -84.3738,
      tennisCourts: 4,
      pickleballCourts: 0,
      pickleballLines: false,
      hasLights: true,
      surfaces: ["Hard"],
      openingHours: [{ days: "Daily", open: "07:00", close: "23:00" }],
      walkOnRules: "First come, first served",
      reservationInfo: null,
    };
    await seed(path, court);
    const legacyPath = "courts/legacy";
    await seed(legacyPath, { ...court, surfaces: ["hard"] });
    await assertSucceeds(updateDoc(doc(asUser("admin"), legacyPath), {
      hasLights: false, editedBy: "admin", editedAt: serverTimestamp(),
    }));
    const name = "Updated Court";
    await assertFails(updateDoc(doc(asUser("player"), path), { name }));
    const adminCourt = doc(asUser("admin"), path);
    await assertFails(updateDoc(adminCourt, { tennisCourts: -1 }));
    await assertFails(updateDoc(adminCourt, { openingHours: "all day" }));
    await assertFails(updateDoc(adminCourt, { openingHours: [court.openingHours[0], { days: "Funday", open: "09:00", close: "20:00" }] }));
    await assertFails(updateDoc(adminCourt, { hasLights: "Yes" }));
    await assertFails(updateDoc(adminCourt, { surfaces: [2] }));
    await assertFails(updateDoc(adminCourt, { walkOnRules: "New policy" }));
    await assertFails(updateDoc(adminCourt, { editedBy: "player", editedAt: serverTimestamp() }));
    await assertFails(updateDoc(adminCourt, { openingHours: null }));
    await assertFails(updateDoc(adminCourt, { openingHours: null, editedBy: "admin", editedAt: Timestamp.fromMillis(1) }));
    for (const invalid of [
      { tennisCourts: 1.5 }, { pickleballCourts: -1 }, { pickleballLines: 0 },
      { hasLights: "Yes" }, { walkOnRules: 42 }, { reservationInfo: [] }, { surfaces: [2] }, { surfaces: ["Gravel"] },
      { openingHours: [{ days: "Funday", open: "09:00", close: "23:00" }] },
      { openingHours: [{ days: "Daily", open: "24:00", close: "23:00" }] },
    ]) {
      await assertFails(updateDoc(adminCourt, { ...invalid, editedBy: "admin", editedAt: serverTimestamp() }));
    }
    await assertFails(updateDoc(adminCourt, {
      openingHours: [{ days: "Daily", open: "22:00", close: "09:00" }],
      editedBy: "admin", editedAt: serverTimestamp(),
    }));
    const hours = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((days) => ({ days, open: "08:00", close: "20:00" }));
    await assertSucceeds(updateDoc(adminCourt, { openingHours: hours, editedBy: "admin", editedAt: serverTimestamp() }));
    const saved = (await getDoc(adminCourt)).data();
    await assertFails(updateDoc(adminCourt, { openingHours: [...hours, hours[0]], editedBy: "admin", editedAt: serverTimestamp() }));
    expect((await getDoc(adminCourt)).data()).toEqual(saved);
    await assertSucceeds(updateDoc(adminCourt, { name }));
    expect((await getDoc(adminCourt)).data()).toMatchObject({ ...court, name, openingHours: hours, editedBy: "admin", editedAt: expect.any(Timestamp) });
  });
});

describe("usage and engagement events", () => {
  it.each([
    ["app_opened", { displayMode: "standalone", platform: "ios" }],
    ["still_here_shown", { courtId: "court-1" }],
    ["still_here_changed", { courtId: "court-1", playerCount: 5 }],
    ["game_overlap_blocked", { courtId: "court-1", action: "join" }],
  ])("accepts the exact %s payload only after a profile exists", async (name, fields) => {
    const db = collection(asUser("alice"), "events");
    await assertFails(addDoc(db, { uid: "alice", eventName: name, timestamp: Timestamp.now(), ...fields }));
    await seed("users/alice", { firstName: "Alice" });
    await assertSucceeds(addDoc(db, { uid: "alice", eventName: name, timestamp: Timestamp.now(), ...fields }));
    await assertFails(addDoc(db, { uid: "alice", eventName: name, timestamp: Timestamp.now(), ...fields, extra: true }));
    for (const missing of Object.keys(fields)) {
      const incomplete = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== missing));
      await assertFails(addDoc(db, { uid: "alice", eventName: name, timestamp: Timestamp.now(), ...incomplete }));
    }
  });

  it("game_overlap_blocked accepts post action and rejects invalid action", async () => {
    await seed("users/alice", { firstName: "Alice" });
    const db = collection(asUser("alice"), "events");
    await assertSucceeds(addDoc(db, { uid: "alice", eventName: "game_overlap_blocked", timestamp: Timestamp.now(), courtId: "court-1", action: "post" }));
    await assertFails(addDoc(db, { uid: "alice", eventName: "game_overlap_blocked", timestamp: Timestamp.now(), courtId: "court-1", action: "delete" }));
  });
});

describe("systemHealth and systemErrors", () => {
  it("allows team members to read and denies player reads and all client writes", async () => {
    await seed("config/teamAccounts", { uids: ["admin"] });
    await seed("systemHealth/deleteExpiredChatsCron", { lastRunAt: Timestamp.now(), status: "ok", error: null });
    await seed("systemErrors/err-1", { functionName: "sendAlertPush", kind: "push_failed", code: "invalid", tokenRemoved: true, createdAt: Timestamp.now() });

    await assertSucceeds(getDoc(doc(asUser("admin"), "systemHealth/deleteExpiredChatsCron")));
    await assertSucceeds(getDoc(doc(asUser("admin"), "systemErrors/err-1")));
    await assertFails(getDoc(doc(asUser("player"), "systemHealth/deleteExpiredChatsCron")));
    await assertFails(getDoc(doc(asUser("player"), "systemErrors/err-1")));

    await assertFails(setDoc(doc(asUser("admin"), "systemHealth/job"), { lastRunAt: Timestamp.now(), status: "ok", error: null }));
    await assertFails(addDoc(collection(asUser("admin"), "systemErrors"), { functionName: "x", kind: "function_error", code: "e", tokenRemoved: false, createdAt: Timestamp.now() }));
    await assertFails(setDoc(doc(asUser("player"), "systemHealth/job"), { lastRunAt: Timestamp.now(), status: "ok", error: null }));
    await assertFails(addDoc(collection(asUser("player"), "systemErrors"), { functionName: "x", kind: "function_error", code: "e", tokenRemoved: false, createdAt: Timestamp.now() }));
  });
});
