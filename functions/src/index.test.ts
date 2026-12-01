import { describe, expect, it, vi, afterEach } from "vitest";
import {
  health,
  handleBudgetAlert,
  parseBudgetMessage,
  shouldCutoff,
} from "./index";
import { handleDeleteAccount } from "./deleteAccount";
import { cleanupDeletedAccount, cleanupDeletedAccounts } from "./cleanupDeletedAccounts";
import { handleMatchUpdated, handleMatchDeleted } from "./matchNotifications";
import { handleGameCreated } from "./gameAlerts";
import {
  sendGameReminders,
  reminderWindow,
  REMINDER_WINDOW_FROM_MINUTES,
  REMINDER_WINDOW_TO_MINUTES,
} from "./gameReminders";
import {
  handleMessageCreated,
  deleteExpiredChatsImpl,
  chatDeletionCutoffMillis,
  GAME_DURATION_MINUTES,
  CHAT_DELETION_DELAY_MINUTES,
} from "./chatNotifications";
import {
  sendAlertPush,
  alertTypeEnabled,
  buildPushMessage,
  pushTitle,
  pushBody,
  type AlertDoc,
  type PushMessage,
  type SendResult,
} from "./alertPush";
import { SETTING_DEFAULTS } from "./alertDefaults";
import { chatMembersFromMatch, backfillChatDoc } from "./chatMembers";

function mockResponse() {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    status: vi.fn(),
    json: vi.fn(),
    set: vi.fn(),
    setHeader: vi.fn(),
    end: vi.fn(),
    send: vi.fn(),
  };
  response.status.mockImplementation((code: number) => {
    response.statusCode = code;
    return response;
  });
  response.json.mockImplementation((body: unknown) => {
    response.body = body;
    return response;
  });
  response.set.mockReturnValue(response);
  response.send.mockReturnValue(response);
  return response;
}

function mockRequest(method: string) {
  return { method, headers: {}, url: "/", get: vi.fn() };
}

function encode(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64");
}

function budgetEvent(data: string) {
  return {
    data: { message: { data, messageId: "1", publishTime: "" } },
  } as never;
}

function mockFetch(responses: { ok: boolean; json?: unknown }[]) {
  let call = 0;
  return vi.fn().mockImplementation(() => {
    const r = responses[call++] ?? { ok: true, json: {} };
    return Promise.resolve({
      ok: r.ok,
      status: r.ok ? 200 : 500,
      statusText: r.ok ? "OK" : "Internal Server Error",
      json: () => Promise.resolve(r.json ?? {}),
    });
  });
}

describe("parseBudgetMessage", () => {
  it("F-04a returns null for empty string", () => {
    expect(parseBudgetMessage("")).toBeNull();
  });

  it("F-04b returns null when costAmount is missing", () => {
    expect(parseBudgetMessage(encode({ budgetAmount: 5 }))).toBeNull();
  });

  it("F-04c returns the parsed amounts for a valid message", () => {
    expect(
      parseBudgetMessage(encode({ costAmount: 3, budgetAmount: 5 })),
    ).toEqual({ costAmount: 3, budgetAmount: 5 });
  });
});

describe("shouldCutoff", () => {
  it("F-04d returns false when cost is below budget", () => {
    expect(shouldCutoff({ costAmount: 4.99, budgetAmount: 5 })).toBe(false);
  });

  it("F-04e returns true when cost equals budget", () => {
    expect(shouldCutoff({ costAmount: 5, budgetAmount: 5 })).toBe(true);
  });

  it("F-04f returns true when cost exceeds budget", () => {
    expect(shouldCutoff({ costAmount: 5.01, budgetAmount: 5 })).toBe(true);
  });
});

describe("billingCutoff handler", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("F-04 does not call billing API when cost is below budget", async () => {
    const fetch = mockFetch([]);
    vi.stubGlobal("fetch", fetch);
    await handleBudgetAlert(
      budgetEvent(encode({ costAmount: 3, budgetAmount: 5 })),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("F-05 detaches billing when cost equals budget", async () => {
    const fetch = mockFetch([
      { ok: true, json: { access_token: "tok" } },
      { ok: true },
    ]);
    vi.stubGlobal("fetch", fetch);
    await handleBudgetAlert(
      budgetEvent(encode({ costAmount: 5, budgetAmount: 5 })),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[1] as [string, RequestInit];
    expect(url).toContain("billingInfo");
    expect(JSON.parse(init.body as string)).toEqual({ billingAccountName: "" });
  });

  it("F-06 detaches billing when cost exceeds budget", async () => {
    const fetch = mockFetch([
      { ok: true, json: { access_token: "tok" } },
      { ok: true },
    ]);
    vi.stubGlobal("fetch", fetch);
    await handleBudgetAlert(
      budgetEvent(encode({ costAmount: 6, budgetAmount: 5 })),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("F-07 does not throw on malformed message data", async () => {
    const fetch = mockFetch([]);
    vi.stubGlobal("fetch", fetch);
    await expect(
      handleBudgetAlert(budgetEvent("not-valid-base64-json!!")),
    ).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("F-08 succeeds when billing is already detached (idempotent)", async () => {
    const fetch = mockFetch([
      { ok: true, json: { access_token: "tok" } },
      { ok: true },
    ]);
    vi.stubGlobal("fetch", fetch);
    await handleBudgetAlert(
      budgetEvent(encode({ costAmount: 5, budgetAmount: 5 })),
    );
    const fetch2 = mockFetch([
      { ok: true, json: { access_token: "tok2" } },
      { ok: true },
    ]);
    vi.stubGlobal("fetch", fetch2);
    await handleBudgetAlert(
      budgetEvent(encode({ costAmount: 5, budgetAmount: 5 })),
    );
    expect(fetch2).toHaveBeenCalledTimes(2);
  });
});

type MockRef = {
  delete: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
};

function makeRef(data: Record<string, unknown> = {}, exists = true): MockRef {
  return {
    delete: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue({ data: () => data, exists }),
  };
}

function makeSnap(data: Record<string, unknown>, ref?: MockRef) {
  const r = ref ?? makeRef();
  return { ref: r, data: () => data };
}

type DeleteDbConfig = {
  matches?: { whereDocs?: ReturnType<typeof makeSnap>[] };
  matchesJoined?: ReturnType<typeof makeSnap>[];
  checkins?: { whereDocs?: ReturnType<typeof makeSnap>[] };
  activeCheckins?: { docRef?: MockRef };
  users?: { docRef?: MockRef };
  teamRef?: MockRef;
  alerts?: ReturnType<typeof makeSnap>[];
  events?: ReturnType<typeof makeSnap>[];
  clientErrors?: ReturnType<typeof makeSnap>[];
  inPersonCounts?: ReturnType<typeof makeSnap>[];
  courtStatus?: ReturnType<typeof makeSnap>[];
  courts?: ReturnType<typeof makeSnap>[];
  messages?: ReturnType<typeof makeSnap>[];
  chats?: ReturnType<typeof makeSnap>[];
};

function makeDb(cfg: DeleteDbConfig = {}) {
  const recursiveDelete = vi.fn().mockResolvedValue(undefined);
  const batchCommit = vi.fn().mockResolvedValue(undefined);
  const matchesHosted = cfg.matches?.whereDocs ?? [];
  const matchesJoined = cfg.matchesJoined ?? [];
  const whereDocs = (name: string, field: string) => {
    if (name === "matches") return field === "hostUid" ? matchesHosted : matchesJoined;
    if (name === "checkins") return cfg.checkins?.whereDocs ?? [];
    return (cfg[name as keyof DeleteDbConfig] as ReturnType<typeof makeSnap>[]) ?? [];
  };
  return {
    collection: (name: string) => ({
      where: (field: string) => ({
        get: () => Promise.resolve({ docs: whereDocs(name, field) }),
      }),
      doc: () => {
        if (name === "activeCheckins") return cfg.activeCheckins?.docRef ?? makeRef();
        if (name === "users") return cfg.users?.docRef ?? makeRef();
        if (name === "config") return cfg.teamRef ?? makeRef();
        return makeRef();
      },
    }),
    collectionGroup: () => ({
      where: () => ({ get: () => Promise.resolve({ docs: cfg.messages ?? [] }) }),
    }),
    recursiveDelete,
    batchCommit,
    batch: () => ({
      delete: (ref: MockRef) => ref.delete(),
      update: (ref: MockRef, data: Record<string, unknown>) => ref.update(data),
      commit: batchCommit,
    }),
  };
}

function makeAuth(deleteUser = vi.fn().mockResolvedValue(undefined)) {
  return { deleteUser };
}

describe("handleDeleteAccount", () => {
  it("F-09 deletes profile, activeCheckin, and auth account when user has no games or checkins", async () => {
    const usersDocRef = makeRef();
    const activeCheckinsRef = makeRef();
    const deleteUser = vi.fn().mockResolvedValue(undefined);
    const db = makeDb({
      matches: { whereDocs: [] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: activeCheckinsRef },
      users: { docRef: usersDocRef },
    });
    await handleDeleteAccount("uid1", db, makeAuth(deleteUser));
    expect(db.recursiveDelete).toHaveBeenCalledWith(usersDocRef);
    expect(activeCheckinsRef.delete).toHaveBeenCalledOnce();
    expect(deleteUser).toHaveBeenCalledWith("uid1");
  });

  it("F-10 hosted game with no other players is deleted", async () => {
    const gameRef = makeRef();
    const gameSnap = makeSnap({ hostUid: "uid1", playerUids: [] }, gameRef);
    const db = makeDb({
      matches: { whereDocs: [gameSnap] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(gameRef.delete).toHaveBeenCalledOnce();
    expect(gameRef.update).not.toHaveBeenCalled();
  });

  it("F-11 hosted game with one other player passes host and removes that player from array", async () => {
    const gameRef = makeRef();
    const gameSnap = makeSnap(
      { hostUid: "uid1", hostName: "Me", playerUids: ["uid2"], playerNames: ["Bob"], spotsTotal: 1 },
      gameRef,
    );
    const db = makeDb({
      matches: { whereDocs: [gameSnap] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(gameRef.update).toHaveBeenCalledOnce();
    const updateArg = gameRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.hostUid).toBe("uid2");
    expect(updateArg.hostName).toBe("Bob");
    expect(updateArg.playerUids).toEqual([]);
    expect(updateArg.playerNames).toEqual([]);
    expect(updateArg.status).toBe("open");
    expect(gameRef.delete).not.toHaveBeenCalled();
  });

  it("F-12 hosted game with multiple players picks first player as new host", async () => {
    const gameRef = makeRef();
    const gameSnap = makeSnap(
      {
        hostUid: "uid1",
        hostName: "Me",
        playerUids: ["uid2", "uid3"],
        playerNames: ["Bob", "Cara"],
        spotsTotal: 3,
      },
      gameRef,
    );
    const db = makeDb({
      matches: { whereDocs: [gameSnap] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    const updateArg = gameRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.hostUid).toBe("uid2");
    expect(updateArg.hostName).toBe("Bob");
    expect(updateArg.playerUids).toEqual(["uid3"]);
    expect(updateArg.playerNames).toEqual(["Cara"]);
    expect(updateArg.status).toBe("open");
  });

  it("F-12b full game becomes open when host deletes their account", async () => {
    const gameRef = makeRef();
    const gameSnap = makeSnap(
      {
        hostUid: "uid1", hostName: "Me",
        playerUids: ["uid2"], playerNames: ["Bob"],
        spotsTotal: 1, status: "full",
      },
      gameRef,
    );
    const db = makeDb({
      matches: { whereDocs: [gameSnap] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    const updateArg = gameRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.playerUids).toEqual([]);
    expect(updateArg.status).toBe("open");
  });

  it("F-13 joined game has uid removed from playerUids and playerNames stay aligned", async () => {
    const joinedRef = makeRef();
    const joinedSnap = makeSnap(
      {
        hostUid: "uid2",
        hostName: "Host",
        playerUids: ["uid3", "uid1"],
        playerNames: ["Cara", "Me"],
        spotsTotal: 3,
      },
      joinedRef,
    );
    const db = makeDb({ matchesJoined: [joinedSnap] });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(joinedRef.update).toHaveBeenCalledOnce();
    const updateArg = joinedRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.playerUids).toEqual(["uid3"]);
    expect(updateArg.playerNames).toEqual(["Cara"]);
    expect(updateArg.status).toBe("open");
  });

  it("F-13b full game becomes open when a joined player deletes their account", async () => {
    const joinedRef = makeRef();
    const joinedSnap = makeSnap(
      {
        hostUid: "uid2", hostName: "Host",
        playerUids: ["uid1"], playerNames: ["Me"],
        spotsTotal: 1, status: "full",
      },
      joinedRef,
    );
    const db = makeDb({ matchesJoined: [joinedSnap] });
    await handleDeleteAccount("uid1", db, makeAuth());
    const updateArg = joinedRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updateArg.playerUids).toEqual([]);
    expect(updateArg.status).toBe("open");
  });

  it("F-14 all checkin documents are deleted", async () => {
    const ref1 = makeRef();
    const ref2 = makeRef();
    const db = makeDb({
      matches: { whereDocs: [] },
      checkins: { whereDocs: [makeSnap({ uid: "uid1" }, ref1), makeSnap({ uid: "uid1" }, ref2)] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(ref1.delete).toHaveBeenCalledOnce();
    expect(ref2.delete).toHaveBeenCalledOnce();
  });

  it("F-15 auth deleteUser is called with the correct uid", async () => {
    const deleteUser = vi.fn().mockResolvedValue(undefined);
    const db = makeDb({
      matches: { whereDocs: [] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("specific-uid", db, { deleteUser });
    expect(deleteUser).toHaveBeenCalledWith("specific-uid");
  });

  it("F-16 deletes multiple hosted games independently", async () => {
    const emptyRef = makeRef();
    const fullRef = makeRef();
    const emptyGame = makeSnap({ hostUid: "uid1", playerUids: [] }, emptyRef);
    const fullGame = makeSnap({ hostUid: "uid1", playerUids: ["uid2"] }, fullRef);
    const db = makeDb({
      matches: { whereDocs: [emptyGame, fullGame] },
      checkins: { whereDocs: [] },
      activeCheckins: { docRef: makeRef() },
      users: { docRef: makeRef() },
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(emptyRef.delete).toHaveBeenCalledOnce();
    expect(fullRef.update).toHaveBeenCalledOnce();
    expect(fullRef.delete).not.toHaveBeenCalled();
  });

  it("F-86b deletes courtStatus documents reported by the uid", async () => {
    const statusRef = makeRef();
    const db = makeDb({ courtStatus: [makeSnap({ reportedBy: "uid1" }, statusRef)] });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(statusRef.delete).toHaveBeenCalledOnce();
  });

  it("F-86 deletes alerts, events, clientErrors and inPersonCounts for the uid", async () => {
    const alertRef = makeRef();
    const eventRef = makeRef();
    const errorRef = makeRef();
    const countRef = makeRef();
    const db = makeDb({
      alerts: [makeSnap({ recipientUid: "uid1" }, alertRef)],
      events: [makeSnap({ uid: "uid1" }, eventRef)],
      clientErrors: [makeSnap({ uid: "uid1" }, errorRef)],
      inPersonCounts: [makeSnap({ uid: "uid1" }, countRef)],
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(alertRef.delete).toHaveBeenCalledOnce();
    expect(eventRef.delete).toHaveBeenCalledOnce();
    expect(errorRef.delete).toHaveBeenCalledOnce();
    expect(countRef.delete).toHaveBeenCalledOnce();
  });

  it("does not touch a court attributed to a different admin", async () => {
    const court = makeRef();
    const db = makeDb({ courts: [makeSnap({ editedBy: "other-admin", name: "Court" }, court)] });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(court.update).not.toHaveBeenCalled();
    expect(court.delete).not.toHaveBeenCalled();
  });

  it("removes court editor attribution while preserving the court", async () => {
    const court = makeRef();
    const db = makeDb({ courts: [makeSnap({ editedBy: "uid1", name: "Court" }, court)] });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(court.update).toHaveBeenCalledExactlyOnceWith({ editedBy: null });
    expect(court.delete).not.toHaveBeenCalled();
  });

  it("finishes deletion if another admin takes over court attribution before cleanup", async () => {
    const court = makeRef({ editedBy: "new-admin" });
    court.update.mockRejectedValueOnce(Object.assign(new Error("Court changed"), { code: 9 }));
    const snapshot = { ...makeSnap({ editedBy: "uid1" }, court), updateTime: {} as NonNullable<import("./accountData").DocSnap["updateTime"]> };
    const auth = makeAuth();
    await handleDeleteAccount("uid1", makeDb({ courts: [snapshot] }), auth);
    expect(court.update).toHaveBeenCalledOnce();
    expect(court.get).toHaveBeenCalledOnce();
    expect(auth.deleteUser).toHaveBeenCalledWith("uid1");
  });

  it("F-87 deletes chat messages found by the senderUid collection-group query", async () => {
    const msgRef = makeRef();
    const db = makeDb({ messages: [makeSnap({ senderUid: "uid1" }, msgRef)] });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(msgRef.delete).toHaveBeenCalledOnce();
  });

  it("F-88 removes the uid from a chat's memberUids and readAt but leaves other members", async () => {
    const chatRef = makeRef();
    const db = makeDb({
      chats: [
        makeSnap({ memberUids: ["uid1", "uid2"], readAt: { uid1: 1, uid2: 2 } }, chatRef),
      ],
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(chatRef.update).toHaveBeenCalledOnce();
    const arg = chatRef.update.mock.calls[0][0] as {
      readAt: Record<string, unknown>;
      memberUids: string[];
    };
    expect(arg.readAt).toEqual({ uid2: 2 });
    expect(arg.memberUids).toEqual(["uid2"]);
  });

  it("F-89 strips memberUids but leaves readAt when the uid has no readAt entry", async () => {
    const chatRef = makeRef();
    const db = makeDb({
      chats: [makeSnap({ memberUids: ["uid1", "uid2"], readAt: { uid2: 2 } }, chatRef)],
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(chatRef.update).toHaveBeenCalledOnce();
    const arg = chatRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.memberUids).toEqual(["uid2"]);
    expect("readAt" in arg).toBe(false);
  });

  it("F-100 clears the chat's last-message fields when the deleted user was the last sender", async () => {
    const chatRef = makeRef();
    const db = makeDb({
      chats: [
        makeSnap(
          {
            memberUids: ["uid1", "uid2"],
            lastMessage: "Court 2?",
            lastSenderUid: "uid1",
            lastSenderName: "Me",
          },
          chatRef,
        ),
      ],
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    const arg = chatRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.lastMessage).toBeNull();
    expect(arg.lastSenderName).toBeNull();
    expect(arg.lastSenderUid).toBeNull();
    expect(arg.memberUids).toEqual(["uid2"]);
  });

  it("F-101 leaves the last-message fields when someone else sent the last message", async () => {
    const chatRef = makeRef();
    const db = makeDb({
      chats: [
        makeSnap(
          {
            memberUids: ["uid1", "uid2"],
            lastMessage: "See you there",
            lastSenderUid: "uid2",
            lastSenderName: "Bob",
          },
          chatRef,
        ),
      ],
    });
    await handleDeleteAccount("uid1", db, makeAuth());
    const arg = chatRef.update.mock.calls[0][0] as Record<string, unknown>;
    expect("lastMessage" in arg).toBe(false);
    expect(arg.memberUids).toEqual(["uid2"]);
  });

  it("F-90 removes the uid from config/teamAccounts uids", async () => {
    const teamRef = makeRef({ uids: ["uid1", "uid2"] });
    const db = makeDb({ teamRef });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(teamRef.update).toHaveBeenCalledOnce();
    const arg = teamRef.update.mock.calls[0][0] as { uids: string[] };
    expect(arg.uids).toEqual(["uid2"]);
  });

  it("F-91 does not touch teamAccounts when the uid is not a team member", async () => {
    const teamRef = makeRef({ uids: ["uid2", "uid3"] });
    const db = makeDb({ teamRef });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(teamRef.update).not.toHaveBeenCalled();
  });

  it("F-92 recursively deletes the user document so the fcmTokens subcollection goes too", async () => {
    const usersRef = makeRef();
    const db = makeDb({ users: { docRef: usersRef } });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(db.recursiveDelete).toHaveBeenCalledWith(usersRef);
  });

  it("F-93 deletes more than 500 events in batches", async () => {
    const eventRef = makeRef();
    const events = Array.from({ length: 600 }, () =>
      makeSnap({ uid: "uid1" }, eventRef),
    );
    const db = makeDb({ events });
    await handleDeleteAccount("uid1", db, makeAuth());
    expect(eventRef.delete).toHaveBeenCalledTimes(600);
    expect(db.batchCommit.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("F-94 deletes all data before Auth, so an Auth failure leaves the data deleted", async () => {
    const usersRef = makeRef();
    const alertRef = makeRef();
    const db = makeDb({
      users: { docRef: usersRef },
      alerts: [makeSnap({ recipientUid: "uid1" }, alertRef)],
    });
    const deleteUser = vi.fn().mockRejectedValue(new Error("auth down"));
    await expect(
      handleDeleteAccount("uid1", db, { deleteUser }),
    ).rejects.toThrow("auth down");
    expect(alertRef.delete).toHaveBeenCalledOnce();
    expect(db.recursiveDelete).toHaveBeenCalledWith(usersRef);
  });

  it("F-95 a retry after an Auth failure finishes and deletes Auth", async () => {
    const db = makeDb({});
    const deleteUser = vi.fn().mockResolvedValue(undefined);
    await handleDeleteAccount("uid1", db, { deleteUser });
    expect(deleteUser).toHaveBeenCalledWith("uid1");
  });
});

describe("cleanupDeletedAccount", () => {
  const goneAuth = { getUser: vi.fn().mockRejectedValue(new Error("not found")) };
  const liveAuth = { getUser: vi.fn().mockResolvedValue({ uid: "uid1" }) };

  it("F-96 cleans an account with no users doc and no Auth account", async () => {
    const alertRef = makeRef();
    const usersRef = makeRef({}, false);
    const db = makeDb({
      users: { docRef: usersRef },
      alerts: [makeSnap({ recipientUid: "uid1" }, alertRef)],
    });
    const cleaned = await cleanupDeletedAccount("uid1", db, goneAuth);
    expect(cleaned).toBe(true);
    expect(alertRef.delete).toHaveBeenCalledOnce();
  });

  it("F-97 leaves an F1-bug account (Auth exists, no users doc) alone", async () => {
    const alertRef = makeRef();
    const usersRef = makeRef({}, false);
    const db = makeDb({
      users: { docRef: usersRef },
      alerts: [makeSnap({ recipientUid: "uid1" }, alertRef)],
    });
    const cleaned = await cleanupDeletedAccount("uid1", db, liveAuth);
    expect(cleaned).toBe(false);
    expect(alertRef.delete).not.toHaveBeenCalled();
  });

  it("F-98 leaves an active account (users doc exists) alone", async () => {
    const alertRef = makeRef();
    const usersRef = makeRef({}, true);
    const db = makeDb({
      users: { docRef: usersRef },
      alerts: [makeSnap({ recipientUid: "uid1" }, alertRef)],
    });
    const cleaned = await cleanupDeletedAccount("uid1", db, goneAuth);
    expect(cleaned).toBe(false);
    expect(alertRef.delete).not.toHaveBeenCalled();
  });

  it("F-99 a second run on already-cleaned data changes nothing", async () => {
    const usersRef = makeRef({}, false);
    const db = makeDb({ users: { docRef: usersRef } });
    await cleanupDeletedAccount("uid1", db, goneAuth);
    expect(db.batchCommit).not.toHaveBeenCalled();
  });
});

describe("cleanupDeletedAccounts orchestrator", () => {
  function makeOrchestratorDb(opts: {
    events?: ReturnType<typeof makeSnap>[];
    alerts?: ReturnType<typeof makeSnap>[];
    clientErrors?: ReturnType<typeof makeSnap>[];
    inPersonCounts?: ReturnType<typeof makeSnap>[];
    messages?: ReturnType<typeof makeSnap>[];
    userDocs?: Record<string, MockRef>;
  }) {
    const batchCommit = vi.fn().mockResolvedValue(undefined);
    const scanDocs = (name: string) => {
      if (name === "events") return opts.events ?? [];
      if (name === "alerts") return opts.alerts ?? [];
      if (name === "clientErrors") return opts.clientErrors ?? [];
      if (name === "inPersonCounts") return opts.inPersonCounts ?? [];
      return [];
    };
    return {
      collection: (name: string) => ({
        where: () => ({
          get: () =>
            Promise.resolve({
              docs:
                name === "alerts" || name === "events"
                  ? scanDocs(name)
                  : [],
            }),
        }),
        get: () => Promise.resolve({ docs: scanDocs(name) }),
        doc: (id: string) => {
          if (name === "users")
            return opts.userDocs?.[id] ?? makeRef({}, false);
          return makeRef();
        },
      }),
      collectionGroup: () => ({
        where: () => ({ get: () => Promise.resolve({ docs: opts.messages ?? [] }) }),
        get: () => Promise.resolve({ docs: opts.messages ?? [] }),
      }),
      recursiveDelete: vi.fn().mockResolvedValue(undefined),
      batchCommit,
      batch: () => ({
        delete: (ref: MockRef) => ref.delete(),
        update: (ref: MockRef, data: Record<string, unknown>) => ref.update(data),
        commit: batchCommit,
      }),
    };
  }

  it("F-102 discovers a uid only from chat messages (senderUid) and cleans it", async () => {
    const msgRef = makeRef();
    const db = makeOrchestratorDb({
      messages: [makeSnap({ senderUid: "ghost" }, msgRef)],
    });
    const goneAuth = { getUser: vi.fn().mockRejectedValue(new Error("gone")) };
    const result = await cleanupDeletedAccounts(db, goneAuth);
    expect(result).toEqual({ scanned: 1, cleaned: 1 });
    expect(msgRef.delete).toHaveBeenCalled();
  });

  it("F-103 cleans a deleted account but leaves an F1-bug account (Auth still exists) alone", async () => {
    const deletedEvent = makeRef();
    const bugEvent = makeRef();
    const db = makeOrchestratorDb({
      events: [
        makeSnap({ uid: "deleted" }, deletedEvent),
        makeSnap({ uid: "f1bug" }, bugEvent),
      ],
    });
    const auth = {
      getUser: vi.fn((uid: string) =>
        uid === "f1bug"
          ? Promise.resolve({ uid })
          : Promise.reject(new Error("gone")),
      ),
    };
    const result = await cleanupDeletedAccounts(db, auth);
    expect(result).toEqual({ scanned: 2, cleaned: 1 });
  });

  it("F-104 a second orchestrator run over empty data cleans nothing", async () => {
    const db = makeOrchestratorDb({});
    const goneAuth = { getUser: vi.fn().mockRejectedValue(new Error("gone")) };
    const result = await cleanupDeletedAccounts(db, goneAuth);
    expect(result).toEqual({ scanned: 0, cleaned: 0 });
    expect(db.batchCommit).not.toHaveBeenCalled();
  });
});

describe("health", () => {
  it("F-01 returns status ok", async () => {
    const response = mockResponse();
    await health(mockRequest("GET") as never, response as never);
    expect(response.json).toHaveBeenCalledTimes(1);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.statusCode).toBe(200);
  });

  it("F-02 does not depend on the request method", async () => {
    for (const method of ["GET", "POST", "HEAD"]) {
      const response = mockResponse();
      await health(mockRequest(method) as never, response as never);
      expect(response.body).toEqual({ status: "ok" });
    }
  });

  it("F-03 is deployed to us-east1 and is public", () => {
    expect(health.__endpoint.region).toEqual(["us-east1"]);
    expect(health.__endpoint.httpsTrigger?.invoker).toEqual(["public"]);
  });
});

function makeAlertDb() {
  const addedAlerts: Record<string, unknown>[] = [];
  return {
    collection: (name: string) => ({
      add: (data: Record<string, unknown>) => {
        if (name === "alerts") addedAlerts.push(data);
        return Promise.resolve({ id: "alert-1" });
      },
    }),
    addedAlerts,
  };
}

const profileDefaults = async () => ({});
const chatAlertsOn = async () => ({ chatMessagesAlert: true });

const baseMatch: Record<string, unknown> = {
  hostUid: "alice",
  hostName: "Alice",
  playerUids: ["bob"],
  playerNames: ["Bob"],
  removedUids: [],
  sport: "tennis",
  format: "doubles",
  startAt: { seconds: 9999999 },
  courtName: "City Park",
};

describe("handleMatchUpdated", () => {
  it("F-17 sends player_left alert to host when non-host player leaves", async () => {
    const db = makeAlertDb();
    const after = { ...baseMatch, playerUids: [], playerNames: [] };
    await handleMatchUpdated("m1", baseMatch, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "alice",
      type: "player_left",
      actorName: "Bob",
      gameId: "m1",
    });
  });

  it("F-18 sends host_transferred alert to new host when host hands off", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
    const after = {
      ...baseMatch,
      hostUid: "bob",
      hostName: "Bob",
      playerUids: [],
      playerNames: [],
    };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "host_transferred",
      actorName: "Alice",
      gameId: "m1",
    });
  });

  it("F-19 sends player_removed alert to removed player when removedUids grows", async () => {
    const db = makeAlertDb();
    const after = {
      ...baseMatch,
      playerUids: [],
      playerNames: [],
      removedUids: ["bob"],
    };
    await handleMatchUpdated("m1", baseMatch, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "player_removed",
      actorName: "Alice",
      gameId: "m1",
    });
  });

  it("F-20 sends no alert when no meaningful change occurs", async () => {
    const db = makeAlertDb();
    const after = { ...baseMatch, status: "full" };
    await handleMatchUpdated("m1", baseMatch, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(0);
  });
});

describe("handleMatchDeleted", () => {
  it("F-21 sends game_deleted alert to each player when game is deleted", async () => {
    const db = makeAlertDb();
    const data = { ...baseMatch, playerUids: ["bob", "cara"], playerNames: ["Bob", "Cara"] };
    await handleMatchDeleted("m1", data, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(2);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "game_deleted",
      actorName: "Alice",
      gameId: "m1",
    });
    expect(db.addedAlerts[1]).toMatchObject({
      recipientUid: "cara",
      type: "game_deleted",
    });
  });

  it("F-22 sends no alerts when deleted game has no players", async () => {
    const db = makeAlertDb();
    const data = { ...baseMatch, playerUids: [], playerNames: [] };
    await handleMatchDeleted("m1", data, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(0);
  });
});

describe("handleMatchUpdated player_joined", () => {
  it("F-30 sends player_joined alert to host when a player joins", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, playerUids: [], playerNames: [] };
    const after = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "alice",
      type: "player_joined",
      actorName: "Bob",
      gameId: "m1",
    });
  });

  it("F-31 player_joined alert includes createdAt", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, playerUids: [], playerNames: [] };
    const after = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0].createdAt).toBeInstanceOf(Date);
  });
});

const baseNewGame: Record<string, unknown> = {
  hostUid: "alice",
  hostName: "Alice",
  courtId: "court-1",
  courtName: "City Park",
  sport: "tennis",
  format: "doubles",
  skillLevel: 3.5,
  spotsTotal: 3,
  playerUids: [],
  playerNames: [],
  startAt: { seconds: 9999999 },
};

function makeUsers(users: Record<string, Record<string, unknown>>) {
  return async () =>
    Object.entries(users).map(([id, data]) => ({ id, data }));
}

describe("handleGameCreated", () => {
  const twoEligible = {
    bob: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: true },
    cara: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: true },
  };

  it("F-23 sends new_game alerts to eligible players", async () => {
    const db = makeAlertDb();
    await handleGameCreated("m1", baseNewGame, makeUsers(twoEligible), db);
    expect(db.addedAlerts).toHaveLength(2);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "new_game",
      gameId: "m1",
      gameSport: "tennis",
      gameCourtName: "City Park",
    });
  });

  it("F-24 never sends an alert to the host", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ alice: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: true } }),
      db,
    );
    const recipients = db.addedAlerts.map((a) => a.recipientUid);
    expect(recipients).not.toContain("alice");
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-25 skips users with newGamesAlert off", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: false } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-26 skips users who don't play the sport", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ bob: { sports: ["pickleball"], skillLevels: { pickleball: 3.5 }, newGamesAlert: true } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-27 skips users outside the skill range", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: { tennis: 2.0 }, newGamesAlert: true } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-28 alerts all players who opted in when game is any level", async () => {
    const db = makeAlertDb();
    const anyGame = { ...baseNewGame, skillLevel: "any" };
    await handleGameCreated(
      "m1",
      anyGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: {}, newGamesAlert: true } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0].recipientUid).toBe("bob");
  });

  it("F-54 sends new_game when newGamesAlert is missing (default on)", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: { tennis: 3.5 } } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "new_game",
      recipientUid: "bob",
    });
  });

  it("F-111 new_game alert stores gameSkill so push/banner/inbox can show it", async () => {
    const db = makeAlertDb();
    await handleGameCreated(
      "m1",
      baseNewGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: true } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0].gameSkill).toBe(3.5);
  });

  it("F-112 new_game alert stores gameSkill as 'any' for any-level games", async () => {
    const db = makeAlertDb();
    const anyGame = { ...baseNewGame, skillLevel: "any" };
    await handleGameCreated(
      "m1",
      anyGame,
      makeUsers({ bob: { sports: ["tennis"], skillLevels: {}, newGamesAlert: true } }),
      db,
    );
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0].gameSkill).toBe("any");
  });
});

describe("sendGameReminders", () => {
  const reminderGame: Record<string, unknown> = {
    hostUid: "alice",
    hostName: "Alice",
    playerUids: ["bob"],
    playerNames: ["Bob"],
    courtId: "court-1",
    courtName: "City Park",
    sport: "tennis",
    format: "doubles",
    startAt: { seconds: 9999999 },
  };

  it("F-29 sends game_reminder to each player with gameRemindersAlert on", async () => {
    const db = makeAlertDb();
    const getUser = async (uid: string) =>
      ({ alice: { gameRemindersAlert: true }, bob: { gameRemindersAlert: true } }[uid] ?? null);
    await sendGameReminders([{ id: "m1", data: reminderGame }], getUser, db);
    expect(db.addedAlerts).toHaveLength(2);
    expect(db.addedAlerts[0]).toMatchObject({ type: "game_reminder", gameId: "m1" });
  });

  it("F-32 skips players with gameRemindersAlert off", async () => {
    const db = makeAlertDb();
    const getUser = async (uid: string) =>
      ({ alice: { gameRemindersAlert: true }, bob: { gameRemindersAlert: false } }[uid] ?? null);
    await sendGameReminders([{ id: "m1", data: reminderGame }], getUser, db);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0].recipientUid).toBe("alice");
  });

  it("F-55 sends game_reminder when gameRemindersAlert is missing (default on)", async () => {
    const db = makeAlertDb();
    const getUser = async (uid: string) =>
      ({ alice: {}, bob: {} }[uid] ?? null);
    await sendGameReminders([{ id: "m1", data: reminderGame }], getUser, db);
    expect(db.addedAlerts).toHaveLength(2);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "game_reminder",
      gameId: "m1",
    });
  });

  it("F-113 game_reminder alert stores playerCount and spotsTotal for push body", async () => {
    const db = makeAlertDb();
    const game = {
      ...reminderGame,
      spotsTotal: 3,
    };
    const getUser = async () => ({ gameRemindersAlert: true });
    await sendGameReminders([{ id: "m1", data: game }], getUser, db);
    expect(db.addedAlerts.length).toBeGreaterThan(0);
    expect(db.addedAlerts[0].playerCount).toBe(2);
    expect(db.addedAlerts[0].spotsTotal).toBe(4);
  });

  it("F-32a reminder window is at least as wide as the 15-minute cron so no start time is skipped", () => {
    const now = 1_000_000_000_000;
    const { fromMs, toMs } = reminderWindow(now);
    expect(fromMs).toBe(now + REMINDER_WINDOW_FROM_MINUTES * 60_000);
    expect(toMs).toBe(now + REMINDER_WINDOW_TO_MINUTES * 60_000);
    expect(toMs - fromMs).toBeGreaterThanOrEqual(15 * 60_000);
  });

  it("F-32b marks each reminded game and never reminds a game twice", async () => {
    const db = makeAlertDb();
    const getUser = async () => ({ gameRemindersAlert: true });
    const marked: string[] = [];
    const markReminded = async (id: string) => {
      marked.push(id);
    };
    await sendGameReminders(
      [{ id: "m1", data: reminderGame }],
      getUser,
      db,
      true,
      markReminded,
    );
    expect(marked).toEqual(["m1"]);

    const alreadyReminded = { ...reminderGame, reminderSent: true };
    const db2 = makeAlertDb();
    const marked2: string[] = [];
    await sendGameReminders(
      [{ id: "m1", data: alreadyReminded }],
      getUser,
      db2,
      true,
      async (id) => {
        marked2.push(id);
      },
    );
    expect(db2.addedAlerts).toHaveLength(0);
    expect(marked2).toEqual([]);
  });
});

describe("handleMessageCreated", () => {
  const chatData: Record<string, unknown> = {
    courtId: "court-1",
    courtName: "City Park",
    sport: "tennis",
    format: "doubles",
    startAt: { seconds: 9999999 },
    hostUid: "alice",
    playerUids: ["bob", "carol"],
    memberUids: ["alice", "bob", "carol"],
  };

  it("F-33 sends new_message alert to all members except the sender", async () => {
    const db = makeAlertDb();
    const msgData: Record<string, unknown> = {
      senderUid: "alice",
      senderName: "Alice",
      text: "Hello",
    };
    await handleMessageCreated("m1", msgData, chatData, db, chatAlertsOn);
    expect(db.addedAlerts).toHaveLength(2);
    const recipients = db.addedAlerts.map((a) => a.recipientUid);
    expect(recipients).toContain("bob");
    expect(recipients).toContain("carol");
    expect(recipients).not.toContain("alice");
  });

  it("F-34 alert has correct type and gameId", async () => {
    const db = makeAlertDb();
    await handleMessageCreated(
      "m1",
      { senderUid: "alice", senderName: "Alice", text: "Hi" },
      chatData,
      db,
      chatAlertsOn,
    );
    expect(db.addedAlerts[0]).toMatchObject({
      type: "new_message",
      gameId: "m1",
      actorName: "Alice",
    });
  });

  it("F-35 no alerts when sender is the only member", async () => {
    const db = makeAlertDb();
    await handleMessageCreated(
      "m1",
      { senderUid: "alice", senderName: "Alice", text: "Hi" },
      { ...chatData, playerUids: [], memberUids: ["alice"] },
      db,
      chatAlertsOn,
    );
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-57 a player's message alerts the host", async () => {
    const db = makeAlertDb();
    await handleMessageCreated(
      "m1",
      { senderUid: "bob", senderName: "Bob", text: "On my way" },
      chatData,
      db,
      chatAlertsOn,
    );
    const recipients = db.addedAlerts.map((a) => a.recipientUid);
    expect(recipients).toContain("alice");
    expect(recipients).not.toContain("bob");
  });
});

describe("alert setting gating (F6)", () => {
  const chatData: Record<string, unknown> = {
    courtId: "court-1",
    courtName: "City Park",
    sport: "tennis",
    format: "doubles",
    startAt: { seconds: 9999999 },
    hostUid: "alice",
    playerUids: ["bob"],
    memberUids: ["alice", "bob"],
  };
  const msg = { senderUid: "alice", senderName: "Alice", text: "Hi" };

  it("F-66 new_message is created when the chat messages alert is on", async () => {
    const db = makeAlertDb();
    await handleMessageCreated("m1", msg, chatData, db, async () => ({
      chatMessagesAlert: true,
    }));
    expect(db.addedAlerts).toHaveLength(1);
  });

  it("F-67 new_message is suppressed when the chat messages alert is off", async () => {
    const db = makeAlertDb();
    await handleMessageCreated("m1", msg, chatData, db, async () => ({
      chatMessagesAlert: false,
    }));
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-68 new_message is suppressed when the setting is missing (default off)", async () => {
    const db = makeAlertDb();
    await handleMessageCreated("m1", msg, chatData, db, async () => ({}));
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-69 new_message is created only for recipients with the setting on", async () => {
    const db = makeAlertDb();
    const chat = {
      ...chatData,
      playerUids: ["bob", "carol"],
      memberUids: ["alice", "bob", "carol"],
    };
    await handleMessageCreated("m1", msg, chat, db, async (uid) => ({
      chatMessagesAlert: uid === "bob",
    }));
    expect(db.addedAlerts.map((a) => a.recipientUid)).toEqual(["bob"]);
  });

  const joinBefore = { ...baseMatch, playerUids: [], playerNames: [] };
  const joinAfter = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
  const leftAfter = { ...baseMatch, playerUids: [], playerNames: [] };
  const removedAfter = {
    ...baseMatch,
    playerUids: [],
    playerNames: [],
    removedUids: ["bob"],
  };
  const handoffBefore = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
  const handoffAfter = {
    ...baseMatch,
    hostUid: "bob",
    hostName: "Bob",
    playerUids: [],
    playerNames: [],
  };
  const changesOff = async () => ({ changesGamesAlert: false });

  it("F-70 player_joined is suppressed when the changes alert is off", async () => {
    const db = makeAlertDb();
    await handleMatchUpdated("m1", joinBefore, joinAfter, db, changesOff);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-71 player_left is suppressed when the changes alert is off", async () => {
    const db = makeAlertDb();
    await handleMatchUpdated("m1", baseMatch, leftAfter, db, changesOff);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-72 player_removed is suppressed when the changes alert is off", async () => {
    const db = makeAlertDb();
    await handleMatchUpdated("m1", baseMatch, removedAfter, db, changesOff);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-73 host_transferred is suppressed when the changes alert is off", async () => {
    const db = makeAlertDb();
    await handleMatchUpdated("m1", handoffBefore, handoffAfter, db, changesOff);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-74 player_joined is created when the changes alert is explicitly on", async () => {
    const db = makeAlertDb();
    await handleMatchUpdated("m1", joinBefore, joinAfter, db, async () => ({
      changesGamesAlert: true,
    }));
    expect(db.addedAlerts).toHaveLength(1);
  });

  it("F-75 game_deleted is suppressed when the changes alert is off", async () => {
    const db = makeAlertDb();
    const data = {
      ...baseMatch,
      playerUids: ["bob", "carol"],
      playerNames: ["Bob", "Carol"],
    };
    await handleMatchDeleted("m1", data, db, changesOff);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-76 game_deleted is created only for recipients with the setting on", async () => {
    const db = makeAlertDb();
    const data = {
      ...baseMatch,
      playerUids: ["bob", "carol"],
      playerNames: ["Bob", "Carol"],
    };
    await handleMatchDeleted("m1", data, db, async (uid) => ({
      changesGamesAlert: uid === "carol",
    }));
    expect(db.addedAlerts.map((a) => a.recipientUid)).toEqual(["carol"]);
  });
});

describe("alert payload fields (F6 regression)", () => {
  it("F-77 game_deleted alert carries every display field unread with createdAt", async () => {
    const db = makeAlertDb();
    const data = {
      ...baseMatch,
      courtId: "court-7",
      playerUids: ["bob"],
      playerNames: ["Bob"],
    };
    await handleMatchDeleted("m1", data, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(1);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "game_deleted",
      gameId: "m1",
      gameCourtId: "court-7",
      gameCourtName: "City Park",
      gameSport: "tennis",
      gameFormat: "doubles",
      gameStartAt: { seconds: 9999999 },
      actorName: "Alice",
      read: false,
    });
    expect(db.addedAlerts[0].createdAt).toBeInstanceOf(Date);
  });

  it("F-78 game_deleted defaults missing court fields to empty strings", async () => {
    const db = makeAlertDb();
    const data = {
      hostUid: "alice",
      hostName: "Alice",
      playerUids: ["bob"],
      playerNames: ["Bob"],
      sport: "tennis",
      format: "doubles",
      startAt: { seconds: 9999999 },
    };
    await handleMatchDeleted("m1", data, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      gameCourtId: "",
      gameCourtName: "",
    });
  });

  it("F-79 player_joined carries full payload and court fallbacks", async () => {
    const db = makeAlertDb();
    const before = {
      hostUid: "alice",
      hostName: "Alice",
      sport: "pickleball",
      format: "singles",
      startAt: { seconds: 123 },
      playerUids: [],
      playerNames: [],
    };
    const after = { ...before, playerUids: ["bob"], playerNames: ["Bob"] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "alice",
      type: "player_joined",
      gameId: "m1",
      gameCourtId: "",
      gameCourtName: "",
      gameSport: "pickleball",
      gameFormat: "singles",
      gameStartAt: { seconds: 123 },
      actorName: "Bob",
      read: false,
    });
    expect(db.addedAlerts[0].createdAt).toBeInstanceOf(Date);
  });

  it("F-114 player_joined stores playerCount and spotsTotal for push body", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, playerUids: [], playerNames: [], spotsTotal: 3 };
    const after = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"], spotsTotal: 3 };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "player_joined",
      playerCount: 2,
      spotsTotal: 4,
    });
  });

  it("F-80 player_joined uses the joined player's name, not another player's", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
    const after = {
      ...baseMatch,
      playerUids: ["bob", "cara"],
      playerNames: ["Bob", "Cara"],
    };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "player_joined",
      actorName: "Cara",
    });
  });

  it("F-81 player_left uses the player who left, aligned by index", async () => {
    const db = makeAlertDb();
    const before = {
      ...baseMatch,
      playerUids: ["bob", "cara"],
      playerNames: ["Bob", "Cara"],
    };
    const after = { ...baseMatch, playerUids: ["bob"], playerNames: ["Bob"] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      type: "player_left",
      actorName: "Cara",
    });
  });

  it("F-82 player_left carries full payload with court fallbacks", async () => {
    const db = makeAlertDb();
    const before = {
      hostUid: "alice",
      hostName: "Alice",
      sport: "tennis",
      format: "doubles",
      startAt: { seconds: 55 },
      playerUids: ["bob"],
      playerNames: ["Bob"],
    };
    const after = { ...before, playerUids: [], playerNames: [] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "alice",
      type: "player_left",
      gameCourtId: "",
      gameCourtName: "",
      gameSport: "tennis",
      gameFormat: "doubles",
      gameStartAt: { seconds: 55 },
      actorName: "Bob",
      read: false,
    });
  });

  it("F-83 player_removed carries full payload with court fallbacks", async () => {
    const db = makeAlertDb();
    const before = {
      hostUid: "alice",
      hostName: "Alice",
      sport: "tennis",
      format: "doubles",
      startAt: { seconds: 77 },
      playerUids: ["bob"],
      playerNames: ["Bob"],
      removedUids: [],
    };
    const after = {
      ...before,
      playerUids: [],
      playerNames: [],
      removedUids: ["bob"],
    };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "player_removed",
      gameCourtId: "",
      gameCourtName: "",
      gameSport: "tennis",
      gameFormat: "doubles",
      gameStartAt: { seconds: 77 },
      actorName: "Alice",
      read: false,
    });
  });

  it("F-84 host_transferred carries full payload with court fallbacks", async () => {
    const db = makeAlertDb();
    const before = {
      hostUid: "alice",
      hostName: "Alice",
      sport: "tennis",
      format: "doubles",
      startAt: { seconds: 88 },
      playerUids: ["bob"],
      playerNames: ["Bob"],
    };
    const after = { ...before, hostUid: "bob", hostName: "Bob", playerUids: [], playerNames: [] };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts[0]).toMatchObject({
      recipientUid: "bob",
      type: "host_transferred",
      gameCourtId: "",
      gameCourtName: "",
      gameSport: "tennis",
      gameFormat: "doubles",
      gameStartAt: { seconds: 88 },
      actorName: "Alice",
      read: false,
    });
  });

  it("F-85 no removal alert fires when removedUids is absent on both sides", async () => {
    const db = makeAlertDb();
    const before = { ...baseMatch, removedUids: undefined };
    const after = { ...baseMatch, removedUids: undefined, status: "full" };
    await handleMatchUpdated("m1", before, after, db, profileDefaults);
    expect(db.addedAlerts).toHaveLength(0);
  });
});

describe("chatMembersFromMatch", () => {
  it("F-58 includes the host first, then players, deduped", () => {
    expect(
      chatMembersFromMatch({ hostUid: "alice", playerUids: ["bob", "carol"] }),
    ).toEqual(["alice", "bob", "carol"]);
  });

  it("F-59 includes the host even with no players", () => {
    expect(chatMembersFromMatch({ hostUid: "alice", playerUids: [] })).toEqual([
      "alice",
    ]);
  });

  it("F-60 drops a player who left or was removed", () => {
    expect(
      chatMembersFromMatch({ hostUid: "alice", playerUids: ["bob"] }),
    ).toEqual(["alice", "bob"]);
  });

  it("F-61 keeps the new host once and drops the old host after handoff", () => {
    expect(
      chatMembersFromMatch({ hostUid: "bob", playerUids: ["bob", "carol"] }),
    ).toEqual(["bob", "carol"]);
  });

  it("F-62 ignores a missing or empty host", () => {
    expect(chatMembersFromMatch({ playerUids: ["bob"] })).toEqual(["bob"]);
    expect(chatMembersFromMatch({ hostUid: "", playerUids: ["bob"] })).toEqual([
      "bob",
    ]);
  });

  it("F-65 treats a missing playerUids field as no players", () => {
    expect(chatMembersFromMatch({ hostUid: "alice" })).toEqual(["alice"]);
  });
});

describe("backfillChatDoc", () => {
  it("F-63 sets memberUids on an old-format chat", () => {
    expect(
      backfillChatDoc({ hostUid: "alice", playerUids: ["bob"] }),
    ).toEqual({ memberUids: ["alice", "bob"] });
  });

  it("F-64 is idempotent when memberUids already exists", () => {
    expect(
      backfillChatDoc({
        hostUid: "alice",
        playerUids: ["bob"],
        memberUids: ["alice", "bob"],
      }),
    ).toBeNull();
  });
});

describe("deleteExpiredChatsImpl", () => {
  function makeChatDb(docs: Array<{ id: string }>) {
    const deletedPaths: string[] = [];
    const db = {
      collection: (name: string) => ({
        where: () => ({
          get: () =>
            Promise.resolve({
              docs: docs.map((d) => ({
                id: d.id,
                ref: { path: `${name}/${d.id}` },
              })),
            }),
        }),
      }),
      recursiveDelete: (ref: { path: string }) => {
        deletedPaths.push(ref.path);
        return Promise.resolve();
      },
      doc: (path: string) => ({ path }),
    };
    return { db, deletedPaths };
  }

  it("F-36 deletes each expired chat with recursiveDelete", async () => {
    const { db, deletedPaths } = makeChatDb([{ id: "m1" }, { id: "m2" }]);
    await deleteExpiredChatsImpl(Date.now(), db as never);
    expect(deletedPaths).toEqual(["chats/m1", "chats/m2"]);
  });

  it("F-37 does nothing when no expired chats exist", async () => {
    const { db, deletedPaths } = makeChatDb([]);
    await deleteExpiredChatsImpl(Date.now(), db as never);
    expect(deletedPaths).toHaveLength(0);
  });

  it("F-37a cutoff keeps a chat until one hour after the game ends", () => {
    const now = 1_000_000_000_000;
    const cutoff = chatDeletionCutoffMillis(now);
    expect(cutoff).toBe(
      now - (GAME_DURATION_MINUTES + CHAT_DELETION_DELAY_MINUTES) * 60_000,
    );
    const startedNinetyMinutesAgo = now - 90 * 60_000;
    const startedTwoHoursAgo = now - 130 * 60_000;
    expect(startedNinetyMinutesAgo > cutoff).toBe(true);
    expect(startedTwoHoursAgo <= cutoff).toBe(true);
  });
});

describe("feature flags in Cloud Functions", () => {
  const twoEligible = {
    bob: { sports: ["tennis"], skillLevels: { tennis: 3.5 }, newGamesAlert: true },
  };

  it("F-38 handleGameCreated sends no alerts when pushAlertsEnabled is false", async () => {
    const db = makeAlertDb();
    await handleGameCreated("m1", baseNewGame, makeUsers(twoEligible), db, false);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-39 handleGameCreated sends alerts when pushAlertsEnabled is true", async () => {
    const db = makeAlertDb();
    await handleGameCreated("m1", baseNewGame, makeUsers(twoEligible), db, true);
    expect(db.addedAlerts).toHaveLength(1);
  });

  it("F-40 sendGameReminders sends no reminders when gameRemindersEnabled is false", async () => {
    const db = makeAlertDb();
    const getUser = async () => ({ gameRemindersAlert: true });
    const game = { id: "m1", data: { hostUid: "alice", playerUids: [], courtId: "c1", sport: "tennis", format: "singles", startAt: { seconds: 9999999 }, courtName: "City Park" } };
    await sendGameReminders([game], getUser, db, false);
    expect(db.addedAlerts).toHaveLength(0);
  });

  it("F-41 sendGameReminders sends reminders when gameRemindersEnabled is true", async () => {
    const db = makeAlertDb();
    const getUser = async (uid: string) =>
      uid === "alice" ? { gameRemindersAlert: true } : null;
    const game = { id: "m1", data: { hostUid: "alice", playerUids: [], courtId: "c1", sport: "tennis", format: "singles", startAt: { seconds: 9999999 }, courtName: "City Park" } };
    await sendGameReminders([game], getUser, db, true);
    expect(db.addedAlerts).toHaveLength(1);
  });
});

describe("alertTypeEnabled", () => {
  it("F-42 maps each alert type to its setting with the right default", () => {
    expect(alertTypeEnabled("new_game", {})).toBe(true);
    expect(alertTypeEnabled("game_reminder", {})).toBe(true);
    expect(alertTypeEnabled("player_joined", {})).toBe(true);
    expect(alertTypeEnabled("game_deleted", {})).toBe(true);
    expect(alertTypeEnabled("new_message", {})).toBe(false);
  });

  it("F-43 respects an explicit setting override", () => {
    expect(alertTypeEnabled("new_game", { newGamesAlert: false })).toBe(false);
    expect(alertTypeEnabled("new_message", { chatMessagesAlert: true })).toBe(
      true,
    );
    expect(
      alertTypeEnabled("player_left", { changesGamesAlert: false }),
    ).toBe(false);
  });

  it("F-43b maps every alert type to the right key and default", () => {
    const cases: Array<{ type: string; key: string; defaultOn: boolean }> = [
      { type: "new_game", key: "newGamesAlert", defaultOn: true },
      { type: "game_reminder", key: "gameRemindersAlert", defaultOn: true },
      { type: "new_message", key: "chatMessagesAlert", defaultOn: false },
      { type: "player_joined", key: "changesGamesAlert", defaultOn: true },
      { type: "player_left", key: "changesGamesAlert", defaultOn: true },
      { type: "player_removed", key: "changesGamesAlert", defaultOn: true },
      { type: "host_transferred", key: "changesGamesAlert", defaultOn: true },
      { type: "game_deleted", key: "changesGamesAlert", defaultOn: true },
    ];
    for (const { type, key, defaultOn } of cases) {
      expect(alertTypeEnabled(type, {})).toBe(defaultOn);
      expect(alertTypeEnabled(type, { [key]: !defaultOn })).toBe(!defaultOn);
      expect(alertTypeEnabled(type, { [key]: defaultOn })).toBe(defaultOn);
    }
  });

  it("F-44 rejects an unknown alert type", () => {
    expect(alertTypeEnabled("mystery", {})).toBe(false);
  });

  it("F-56 derives one default per setting key", () => {
    expect(SETTING_DEFAULTS).toEqual({
      newGamesAlert: true,
      changesGamesAlert: true,
      gameRemindersAlert: true,
      chatMessagesAlert: false,
    });
  });
});

describe("buildPushMessage", () => {
  const START = new Date("2026-10-25T22:00:00Z");
  const SAME_DAY = new Date("2026-10-25T12:00:00Z");
  const DAY_BEFORE = new Date("2026-10-24T12:00:00Z");
  const LONG_BEFORE = new Date("2026-10-20T12:00:00Z");

  it("F-45 builds the new_game push with skill, time and spots", () => {
    const alert: AlertDoc = {
      recipientUid: "bob",
      type: "new_game",
      gameId: "m1",
      gameCourtId: "c1",
      gameCourtName: "Bitsy Grant Tennis Center",
      gameSport: "pickleball",
      gameFormat: "doubles",
      gameSkill: 3,
      gameStartAt: START,
      spotsOpen: 2,
    };
    expect(buildPushMessage(alert).title).toBe(
      "New doubles game at Bitsy Grant Tennis Center",
    );
    expect(pushBody(alert, SAME_DAY)).toBe(
      "Pickleball · 3.0 · Today 6:00 PM · 2 spots open",
    );
    expect(buildPushMessage(alert).data).toEqual({
      type: "new_game",
      gameId: "m1",
      gameCourtId: "c1",
    });
  });

  it("F-46 new_game omits skill for an any-level game and uses singular spot", () => {
    expect(
      pushBody(
        {
          recipientUid: "b",
          type: "new_game",
          gameCourtName: "Grove Park",
          gameSport: "tennis",
          gameFormat: "singles",
          gameSkill: "any",
          gameStartAt: START,
          spotsOpen: 1,
        },
        SAME_DAY,
      ),
    ).toBe("Tennis · Today 6:00 PM · 1 spot open");
  });

  it("F-105 new_game shows Tomorrow and another day", () => {
    const base: AlertDoc = {
      recipientUid: "b",
      type: "new_game",
      gameCourtName: "Grove Park",
      gameSport: "tennis",
      gameFormat: "singles",
      gameStartAt: START,
      spotsOpen: 2,
    };
    expect(pushBody(base, DAY_BEFORE)).toContain("Tomorrow 6:00 PM");
    expect(pushBody(base, LONG_BEFORE)).toContain("Oct 25 6:00 PM");
  });

  it("F-106 reminder push shows time and player count", () => {
    expect(
      pushBody({
        recipientUid: "b",
        type: "game_reminder",
        gameFormat: "doubles",
        gameCourtName: "Bitsy Grant",
        gameStartAt: START,
        playerCount: 4,
        spotsTotal: 4,
      }),
    ).toBe("Doubles at Bitsy Grant · 6:00 PM · 4 of 4 players");
    expect(
      buildPushMessage({
        recipientUid: "b",
        type: "game_reminder",
        gameFormat: "doubles",
        gameCourtName: "Bitsy Grant",
      }).title,
    ).toBe("Starts in 1 hour");
  });

  it("F-107 player_joined push shows spots filled", () => {
    expect(
      pushBody({
        recipientUid: "b",
        type: "player_joined",
        actorName: "Jordan T.",
        gameFormat: "singles",
        gameCourtName: "Grove Park",
        playerCount: 2,
        spotsTotal: 2,
      }),
    ).toBe("Singles at Grove Park · 2 of 2 spots filled");
  });

  it("F-108 game_deleted push shows cancel time and date", () => {
    const alert: AlertDoc = {
      recipientUid: "b",
      type: "game_deleted",
      actorName: "Alex M.",
      gameFormat: "doubles",
      gameCourtName: "Peters Parking Deck",
      gameStartAt: START,
    };
    expect(pushTitle(alert)).toBe("Alex M. cancelled Doubles at 6:00 PM");
    expect(pushBody(alert)).toBe("Peters Parking Deck · Oct 25");
  });

  it("F-109 new_message push title names the game, not 'sent a message'", () => {
    expect(
      pushTitle({
        recipientUid: "b",
        type: "new_message",
        actorName: "Priya K.",
        gameFormat: "singles",
        gameCourtName: "Candler Park",
      }),
    ).toBe("Priya K. in Singles · Candler Park");
  });

  it("F-110 player_removed push is unchanged", () => {
    expect(
      pushBody({
        recipientUid: "bob",
        type: "player_removed",
        actorName: "Alex",
        gameFormat: "Doubles",
        gameCourtName: "Bitsy Grant",
      }),
    ).toBe("Alex's doubles at Bitsy Grant");
  });
});

function makePushDeps(
  overrides: {
    user?: Record<string, unknown> | null;
    tokens?: string[];
    send?: (tokens: string[], message: PushMessage) => Promise<SendResult>;
  } = {},
) {
  const events: Record<string, unknown>[] = [];
  const deleted: Array<{ uid: string; token: string }> = [];
  const sent: Array<{ tokens: string[]; message: PushMessage }> = [];
  const deps = {
    getUser: async () =>
      overrides.user === undefined
        ? { notificationsEnabled: true }
        : overrides.user,
    getTokens: async () => overrides.tokens ?? ["tok-1"],
    sendPush: async (tokens: string[], message: PushMessage) => {
      sent.push({ tokens, message });
      return overrides.send
        ? overrides.send(tokens, message)
        : { results: tokens.map(() => ({ success: true })) };
    },
    logEvent: async (data: Record<string, unknown>) => {
      events.push(data);
    },
    deleteToken: async (uid: string, token: string) => {
      deleted.push({ uid, token });
    },
  };
  return { deps, events, deleted, sent };
}

const baseAlert: AlertDoc = {
  recipientUid: "bob",
  type: "new_game",
  gameId: "m1",
  gameCourtId: "c1",
  gameCourtName: "City Park",
  gameSport: "tennis",
  gameFormat: "doubles",
  spotsOpen: 2,
};

describe("sendAlertPush", () => {
  it("F-47 sends to every token and logs notification_sent", async () => {
    const { deps, events, sent } = makePushDeps({ tokens: ["tok-1", "tok-2"] });
    await sendAlertPush(baseAlert, deps);
    expect(sent).toHaveLength(1);
    expect(sent[0].tokens).toEqual(["tok-1", "tok-2"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventName: "notification_sent",
      uid: "bob",
      matchId: "m1",
      alertType: "new_game",
    });
  });

  it("F-48 sends nothing when the recipient has no profile", async () => {
    const { deps, events, sent } = makePushDeps({ user: null });
    await sendAlertPush(baseAlert, deps);
    expect(sent).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("F-49 skips when the master notifications toggle is off", async () => {
    const { deps, sent } = makePushDeps({
      user: { notificationsEnabled: false, newGamesAlert: true },
    });
    await sendAlertPush(baseAlert, deps);
    expect(sent).toHaveLength(0);
  });

  it("F-50 skips when the alert type is turned off", async () => {
    const { deps, sent } = makePushDeps({
      user: { notificationsEnabled: true, newGamesAlert: false },
    });
    await sendAlertPush(baseAlert, deps);
    expect(sent).toHaveLength(0);
  });

  it("F-51 does not send a chat push unless chatMessagesAlert is on", async () => {
    const chatAlert: AlertDoc = { ...baseAlert, type: "new_message" };
    const off = makePushDeps({ user: { notificationsEnabled: true } });
    await sendAlertPush(chatAlert, off.deps);
    expect(off.sent).toHaveLength(0);

    const on = makePushDeps({
      user: { notificationsEnabled: true, chatMessagesAlert: true },
    });
    await sendAlertPush(chatAlert, on.deps);
    expect(on.sent).toHaveLength(1);
  });

  it("F-52 sends nothing and logs nothing when there are no tokens", async () => {
    const { deps, events, sent } = makePushDeps({ tokens: [] });
    await sendAlertPush(baseAlert, deps);
    expect(sent).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("F-53 prunes tokens the push rejected as invalid", async () => {
    const { deps, deleted, events } = makePushDeps({
      tokens: ["good", "dead"],
      send: async () => ({
        results: [{ success: true }, { success: false, invalidToken: true }],
      }),
    });
    await sendAlertPush(baseAlert, deps);
    expect(deleted).toEqual([{ uid: "bob", token: "dead" }]);
    expect(events).toHaveLength(1);
  });

  it("logs a systemErrors push_failed entry when push fails and removes invalid tokens", async () => {
    const systemErrors: Record<string, unknown>[] = [];
    const { deps, deleted } = makePushDeps({
      tokens: ["dead", "temp"],
      send: async () => ({
        results: [
          { success: false, invalidToken: true, errorCode: "messaging/registration-token-not-registered" },
          { success: false, invalidToken: false, errorCode: "messaging/internal-error" },
        ],
      }),
    });
    await sendAlertPush(baseAlert, {
      ...deps,
      logSystemError: async (entry) => {
        systemErrors.push(entry);
      },
    });
    expect(deleted).toEqual([{ uid: "bob", token: "dead" }]);
    expect(systemErrors).toHaveLength(2);
    expect(systemErrors.find((entry) => entry.code === "messaging/registration-token-not-registered")).toMatchObject({
      functionName: "sendAlertPush",
      kind: "push_failed",
      code: "messaging/registration-token-not-registered",
      tokenRemoved: true,
    });
    expect(systemErrors.find((entry) => entry.code === "messaging/internal-error")).toMatchObject({
      functionName: "sendAlertPush",
      kind: "push_failed",
      code: "messaging/internal-error",
      tokenRemoved: false,
    });
    expect(systemErrors.find((entry) => entry.code === "messaging/registration-token-not-registered")).not.toHaveProperty("uid");
  });
});

it("does not report an expired token as removed when the deletion fails", async () => {
  const logSystemError = vi.fn(async () => {});
  await expect(sendAlertPush({ recipientUid: "player", type: "new_game" }, {
    getUser: async () => ({}),
    getTokens: async () => ["expired"],
    sendPush: async () => ({ results: [{ success: false, invalidToken: true }] }),
    logEvent: async () => {},
    deleteToken: async () => { throw new Error("Delete unavailable"); },
    logSystemError,
  })).rejects.toThrow("Delete unavailable");
  expect(logSystemError).toHaveBeenCalledWith(expect.objectContaining({ tokenRemoved: false }));
});

it("records a rejected multicast operation as a failed push", async () => {
  const logSystemError = vi.fn(async () => {});
  await expect(sendAlertPush({ recipientUid: "player", type: "new_game" }, {
    getUser: async () => ({}),
    getTokens: async () => ["token"],
    sendPush: async () => { throw new Error("Messaging unavailable"); },
    logEvent: async () => {},
    deleteToken: async () => {},
    logSystemError,
  })).rejects.toThrow("Messaging unavailable");
  expect(logSystemError).toHaveBeenCalledWith(expect.objectContaining({ kind: "push_failed" }));
});

it("keeps send analytics when only the new health write fails", async () => {
  const logEvent = vi.fn(async () => {});
  await sendAlertPush({ recipientUid: "player", type: "new_game" }, {
    getUser: async () => ({}),
    getTokens: async () => ["working", "expired"],
    sendPush: async () => ({ results: [{ success: true }, { success: false, invalidToken: true }] }),
    logEvent,
    deleteToken: async () => {},
    logSystemError: async () => { throw new Error("Health write unavailable"); },
  });
  expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ eventName: "notification_sent" }));
});
