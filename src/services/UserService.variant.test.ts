import { beforeEach, describe, expect, it, vi } from "vitest";

const transactionGet = vi.fn();
const transactionSet = vi.fn();
const runTransaction = vi.fn();

vi.mock("firebase/firestore", () => ({
  deleteDoc: vi.fn(),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join("/") })),
  getDoc: vi.fn(),
  onSnapshot: vi.fn(),
  runTransaction: (...args: unknown[]) => runTransaction(...args),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
}));
vi.mock("firebase/functions", () => ({ httpsCallable: vi.fn() }));
vi.mock("./firebase", () => ({ db: {}, functions: {} }));

import { UserService } from "./UserService";

function deferredTransaction() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  runTransaction.mockImplementation(
    async (
      _db: unknown,
      update: (transaction: unknown) => Promise<unknown>,
    ) => {
      await gate;
      return update({ get: transactionGet, set: transactionSet });
    },
  );
  return release;
}

beforeEach(() => {
  transactionGet.mockReset();
  transactionSet.mockReset();
  runTransaction.mockReset();
  transactionGet.mockResolvedValue({ data: () => ({}) });
});

describe("UserService.assignCheckinVariant", () => {
  it("U-300 overlapping calls for one player share one transaction and one variant", async () => {
    const release = deferredTransaction();
    const first = UserService.assignCheckinVariant("u1");
    const second = UserService.assignCheckinVariant("u1");
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(transactionSet).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(["auto_on", "auto_off"]).toContain(a);
  });

  it("U-301 many overlapping calls all get the same variant", async () => {
    const release = deferredTransaction();
    const calls = Array.from({ length: 8 }, () =>
      UserService.assignCheckinVariant("u1"),
    );
    release();
    const results = await Promise.all(calls);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(new Set(results).size).toBe(1);
  });

  it("U-302 overlapping calls for different players do not share", async () => {
    const release = deferredTransaction();
    const first = UserService.assignCheckinVariant("u1");
    const second = UserService.assignCheckinVariant("u2");
    release();
    await Promise.all([first, second]);
    expect(runTransaction).toHaveBeenCalledTimes(2);
    expect(transactionSet).toHaveBeenCalledTimes(2);
  });

  it("U-303 a call after the first one finishes starts a new transaction", async () => {
    const release = deferredTransaction();
    const first = UserService.assignCheckinVariant("u1");
    release();
    await first;
    transactionGet.mockResolvedValue({ data: () => ({ checkinVariant: "auto_on" }) });
    const second = await UserService.assignCheckinVariant("u1");
    expect(runTransaction).toHaveBeenCalledTimes(2);
    expect(second).toBe("auto_on");
  });

  it("U-304 an existing variant is returned and not overwritten", async () => {
    transactionGet.mockResolvedValue({ data: () => ({ checkinVariant: "auto_off" }) });
    runTransaction.mockImplementation(
      async (
        _db: unknown,
        update: (transaction: unknown) => Promise<unknown>,
      ) => update({ get: transactionGet, set: transactionSet }),
    );
    const variant = await UserService.assignCheckinVariant("u1");
    expect(variant).toBe("auto_off");
    expect(transactionSet).not.toHaveBeenCalled();
  });

  it("U-305 a failed assignment rejects every waiting call and the next call retries", async () => {
    let fail = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    runTransaction.mockImplementation(
      async (
        _db: unknown,
        update: (transaction: unknown) => Promise<unknown>,
      ) => {
        await gate;
        if (fail) {
          throw new Error("permission-denied");
        }
        return update({ get: transactionGet, set: transactionSet });
      },
    );
    const first = UserService.assignCheckinVariant("u1");
    const second = UserService.assignCheckinVariant("u1");
    release();
    await expect(first).rejects.toThrow("permission-denied");
    await expect(second).rejects.toThrow("permission-denied");
    fail = false;
    const retry = await UserService.assignCheckinVariant("u1");
    expect(["auto_on", "auto_off"]).toContain(retry);
    expect(runTransaction).toHaveBeenCalledTimes(2);
  });
});
