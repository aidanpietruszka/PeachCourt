import { describe, expect, it, vi } from "vitest";
import { runFunctionWithErrorLog, runScheduledJob } from "./systemHealth";

function makeHealthDb() {
  const health = new Map<string, Record<string, unknown>>();
  const errors: Record<string, unknown>[] = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === "systemHealth") health.set(id, data);
        },
      }),
      add: async (data: Record<string, unknown>) => {
        if (name === "systemErrors") errors.push(data);
        return { id: `err-${errors.length}` };
      },
    }),
  };
  return { db, health, errors };
}

describe("runScheduledJob", () => {
  it("writes systemHealth ok on success", async () => {
    const { db, health, errors } = makeHealthDb();
    await runScheduledJob("deleteExpiredChatsCron", db, async () => undefined);
    expect(health.get("deleteExpiredChatsCron")).toMatchObject({
      status: "ok",
      error: null,
    });
    expect(health.get("deleteExpiredChatsCron")?.lastRunAt).toBeInstanceOf(Date);
    expect(errors).toHaveLength(0);
  });

  it("writes systemHealth error and systemErrors entry on failure", async () => {
    const { db, health, errors } = makeHealthDb();
    const boom = Object.assign(new Error("deadline exceeded"), { code: "deadline-exceeded" });
    await expect(
      runScheduledJob("gameRemindersCron", db, async () => {
        throw boom;
      }),
    ).rejects.toThrow("deadline exceeded");
    expect(health.get("gameRemindersCron")).toMatchObject({
      status: "error",
      error: "deadline exceeded",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      functionName: "gameRemindersCron",
      kind: "function_error",
      code: "deadline-exceeded",
      tokenRemoved: false,
    });
    expect(errors[0]).not.toHaveProperty("uid");
  });
});

describe("runFunctionWithErrorLog", () => {
  it("logs a systemErrors entry without uid or message text and rethrows", async () => {
    const { db, errors } = makeHealthDb();
    const fn = vi.fn().mockRejectedValue(new Error("firestore unavailable"));
    await expect(runFunctionWithErrorLog("onMatchCreated", db, fn)).rejects.toThrow("firestore unavailable");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      functionName: "onMatchCreated",
      kind: "function_error",
      code: "Error",
      tokenRemoved: false,
    });
    expect(errors[0]).not.toHaveProperty("uid");
    expect(errors[0]).not.toHaveProperty("message");
  });

  it("rethrows the original error even when writing systemErrors fails", async () => {
    const db = {
      collection: () => ({
        doc: () => ({ set: async () => undefined }),
        add: async () => {
          throw new Error("health log unavailable");
        },
      }),
    };
    await expect(
      runFunctionWithErrorLog("onMatchCreated", db, async () => {
        throw new Error("original failure");
      }),
    ).rejects.toThrow("original failure");
    await expect(
      runScheduledJob("gameRemindersCron", db, async () => {
        throw new Error("scheduled failure");
      }),
    ).rejects.toThrow("scheduled failure");
  });
});
