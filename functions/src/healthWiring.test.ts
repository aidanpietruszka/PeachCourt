import { beforeEach, expect, it, vi } from "vitest";
import { billingCutoff, deleteExpiredChatsCron, gameRemindersCron, onAlertCreated, onMatchCreated, onMatchUpdated, onMatchDeleted, onChatMessageCreated } from "./index";

const mocks = vi.hoisted(() => ({
  collection: vi.fn(),
  sendEachForMulticast: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("firebase-admin/firestore", async (original) => ({
  ...await original<typeof import("firebase-admin/firestore")>(),
  getFirestore: () => ({ collection: mocks.collection, runTransaction: mocks.runTransaction }),
}));
vi.mock("firebase-admin/messaging", () => ({
  getMessaging: () => ({ sendEachForMulticast: mocks.sendEachForMulticast }),
}));

beforeEach(() => vi.resetAllMocks());

it.each([
  ["deleteExpiredChatsCron", "chats", deleteExpiredChatsCron],
  ["gameRemindersCron", "matches", gameRemindersCron],
] as const)("%s records both outcomes through the exported scheduled handler", async (name, source, handler) => {
  const get = vi.fn().mockResolvedValue({ docs: [] });
  const where = vi.fn();
  where.mockReturnValue({ where, get });
  const set = vi.fn().mockResolvedValue(undefined);
  const add = vi.fn().mockResolvedValue(undefined);
  const healthDoc = vi.fn().mockReturnValue({ set });
  mocks.collection.mockImplementation((collection) => {
    if (collection === source) return { where };
    if (collection === "config") return { doc: () => ({ get: async () => ({ exists: false }) }) };
    if (collection === "systemHealth") return { doc: healthDoc };
    if (collection === "systemErrors") return { add };
    throw new Error(`Unexpected collection ${collection}`);
  });

  const event = { jobName: name, scheduleTime: new Date().toISOString() };
  await handler.run(event);
  expect(healthDoc).toHaveBeenCalledWith(name);
  expect(set).toHaveBeenNthCalledWith(1, { lastRunAt: expect.any(Date), status: "ok", error: null });
  expect(add).not.toHaveBeenCalled();

  get.mockRejectedValue(new Error("query failed"));
  await expect(handler.run(event)).rejects.toThrow("query failed");
  expect(set).toHaveBeenNthCalledWith(2, { lastRunAt: expect.any(Date), status: "error", error: "query failed" });
  expect(add).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith({
    functionName: name, kind: "function_error", code: "Error", tokenRemoved: false, createdAt: expect.any(Date),
  });
});

it("records a failed push through the alert creation handler", async () => {
  const deleted = vi.fn().mockResolvedValue(undefined);
  const add = vi.fn().mockResolvedValue(undefined);
  mocks.sendEachForMulticast.mockResolvedValue({
    responses: [{ success: false, error: { code: "messaging/registration-token-not-registered" } }],
  });
  mocks.collection.mockImplementation((collection) => {
    if (collection === "users") return { doc: () => ({
      get: async () => ({ exists: true, data: () => ({ notificationsEnabled: true }) }),
      collection: () => ({ get: async () => ({ docs: [{ id: "expired" }] }), doc: () => ({ delete: deleted }) }),
    }) };
    return { add: collection === "systemErrors" ? add : vi.fn() };
  });
  const event = {
    params: { alertId: "a" },
    data: { data: () => ({ recipientUid: "player", type: "new_game" }) },
  } as Parameters<typeof onAlertCreated.run>[0];
  await onAlertCreated.run(event);
  expect(deleted).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledExactlyOnceWith({
    functionName: "sendAlertPush", kind: "push_failed", code: "messaging/registration-token-not-registered",
    tokenRemoved: true, createdAt: expect.any(Date),
  });
});

it.each([
  ["onMatchCreated", onMatchCreated],
  ["onMatchUpdated", onMatchUpdated],
  ["onMatchDeleted", onMatchDeleted],
  ["onChatMessageCreated", onChatMessageCreated],
  ["onAlertCreated", onAlertCreated],
] as const)("%s logs an exact function error and rethrows the original failure", async (name, handler) => {
  const error = Object.assign(new Error("internal query failed"), { code: "unavailable" });
  const add = vi.fn().mockResolvedValue(undefined);
  mocks.runTransaction.mockRejectedValue(error);
  mocks.collection.mockImplementation((collection) => {
    if (collection === "systemErrors") return { add };
    throw error;
  });
  const snapshot = { data: () => ({ recipientUid: "player", type: "new_game" }) };
  const event = {
    params: { matchId: "m", alertId: "a", msgId: "msg" },
    data: { ...snapshot, before: snapshot, after: snapshot },
  };
  await expect((handler.run as (input: unknown) => Promise<unknown>)(event)).rejects.toBe(error);
  expect(add).toHaveBeenCalledExactlyOnceWith({
    functionName: name, kind: "function_error", code: "unavailable", tokenRemoved: false, createdAt: expect.any(Date),
  });
});

it("logs billing cutoff handler failures without calling billing", async () => {
  const error = Object.assign(new Error("invalid delivery"), { code: "invalid-event" });
  const add = vi.fn().mockResolvedValue(undefined);
  mocks.collection.mockReturnValue({ add });
  const event = {
    get data() { throw error; },
  } as Parameters<typeof billingCutoff.run>[0];
  await expect(billingCutoff.run(event)).rejects.toBe(error);
  expect(add).toHaveBeenCalledExactlyOnceWith({
    functionName: "billingCutoff", kind: "function_error", code: "invalid-event", tokenRemoved: false, createdAt: expect.any(Date),
  });
});
