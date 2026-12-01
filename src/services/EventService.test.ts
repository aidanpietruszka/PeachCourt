import { afterEach, beforeEach, expect, it, vi } from "vitest";

const addDoc = vi.hoisted(() => vi.fn());
vi.mock("firebase/firestore", () => ({
  addDoc, collection: (_db: unknown, path: string) => path,
  Timestamp: { now: () => "server-test-time" },
}));
vi.mock("./firebase", () => ({
  db: {}, auth: { currentUser: { uid: "tester" }, authStateReady: async () => undefined },
}));

beforeEach(() => {
  vi.resetModules();
  addDoc.mockReset().mockResolvedValue(undefined);
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    clear: () => values.clear(),
  });
});
afterEach(() => vi.unstubAllGlobals());

it.each(["join", "post"] as const)("deduplicates concurrent %s events per game and retries failed writes", async (action) => {
  const { EventService } = await import("./EventService");
  const args = ["court", action, "game"] as const;
  addDoc.mockRejectedValueOnce(new Error("offline"));
  await expect(EventService.recordOverlapBlocked(...args)).rejects.toThrow("offline");
  await Promise.all([EventService.recordOverlapBlocked(...args), EventService.recordOverlapBlocked(...args)]);
  await EventService.recordOverlapBlocked(...args);
  expect(addDoc).toHaveBeenCalledTimes(2);
  expect(addDoc).toHaveBeenLastCalledWith("events", {
    uid: "tester", eventName: "game_overlap_blocked", courtId: "court", action, timestamp: "server-test-time",
  });

  await EventService.recordOverlapBlocked("court", action, "other-game");
  vi.resetModules();
  const reopened = (await import("./EventService")).EventService;
  await reopened.recordOverlapBlocked(...args);
  expect(addDoc).toHaveBeenCalledTimes(3);
  sessionStorage.clear();
  await reopened.recordOverlapBlocked(...args);
  expect(addDoc).toHaveBeenCalledTimes(4);
});
