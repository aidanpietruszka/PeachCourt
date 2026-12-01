import { describe, expect, it, vi } from "vitest";
import { fetchUsersDirectory } from "./usersDirectory";

describe("fetchUsersDirectory", () => {
  it("rejects unauthenticated or anonymous callers", async () => {
    const deps = {
      db: { doc: vi.fn() },
      auth: { listUsers: vi.fn() },
    };
    await expect(fetchUsersDirectory(undefined, undefined, deps)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(fetchUsersDirectory("u1", "anonymous", deps)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("rejects callers who are not in config/teamAccounts", async () => {
    const deps = {
      db: {
        doc: () => ({
          get: async () => ({ data: () => ({ uids: ["admin-1"] }) }),
        }),
      },
      auth: { listUsers: vi.fn() },
    };
    await expect(fetchUsersDirectory("player-1", "password", deps)).rejects.toMatchObject({ code: "permission-denied" });
    expect(deps.auth.listUsers).not.toHaveBeenCalled();
  });

  it("rejects callers when teamAccounts is missing or malformed", async () => {
    const listUsers = vi.fn();
    await expect(fetchUsersDirectory("player-1", "password", {
      db: { doc: () => ({ get: async () => ({ data: () => undefined }) }) },
      auth: { listUsers },
    })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(fetchUsersDirectory("player-1", "password", {
      db: { doc: () => ({ get: async () => ({ data: () => ({ uids: "player-1" }) }) }) },
      auth: { listUsers },
    })).rejects.toMatchObject({ code: "permission-denied" });
    expect(listUsers).not.toHaveBeenCalled();
  });

  it("returns paginated uid, email, and lastSignInAt for all auth accounts including team members", async () => {
    const listUsers = vi.fn()
      .mockResolvedValueOnce({
        users: [
          { uid: "admin-1", email: "admin@test.com", metadata: { lastSignInTime: "2026-11-30T18:00:00Z" } },
          { uid: "player-1", email: undefined, metadata: {} },
        ],
        pageToken: "next-page",
      })
      .mockResolvedValueOnce({
        users: [
          { uid: "player-2", email: "", metadata: { lastSignInTime: "invalid-date" } },
        ],
      });
    const deps = {
      db: {
        doc: () => ({
          get: async () => ({ data: () => ({ uids: ["admin-1"] }) }),
        }),
      },
      auth: { listUsers },
    };

    const result = await fetchUsersDirectory("admin-1", "password", deps);
    expect(listUsers).toHaveBeenCalledTimes(2);
    expect(result).toEqual([
      { uid: "admin-1", email: "admin@test.com", lastSignInAt: Date.parse("2026-11-30T18:00:00Z") },
      { uid: "player-1", email: null, lastSignInAt: null },
      { uid: "player-2", email: null, lastSignInAt: null },
    ]);
  });
});
