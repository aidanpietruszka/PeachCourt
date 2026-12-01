import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAdminAuth as mountAdminAuth } from "./useAdminAuth";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  observe: vi.fn(),
  status: vi.fn(),
  log: vi.fn(),
}));

vi.mock("react", () => ({
  useEffect: (effect: () => void) => effect(),
  useState: (initial: string) => [initial, mocks.status],
}));
vi.mock("firebase/auth", () => ({ onAuthStateChanged: mocks.observe }));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  onSnapshot: mocks.listen,
}));
vi.mock("../utils/logDashboardFailure", () => ({ logDashboardFailure: mocks.log }));
vi.mock("../firebase", () => ({ auth: {}, db: {} }));

function observeAuth() {
  mountAdminAuth();
  return mocks.observe.mock.calls[0][1] as (user: { uid: string } | null) => void;
}

function membership(data?: { uids?: string[] }) {
  return { data: () => data, metadata: { fromCache: false, hasPendingWrites: false } };
}

describe("SAC-61 dashboard access verification", () => {
  beforeEach(() => vi.resetAllMocks());

  it("denies access when a legacy allow-list has no uids field", () => {
    observeAuth()({ uid: "admin" });
    mocks.listen.mock.calls[0][2](membership({}));
    expect(mocks.status).toHaveBeenLastCalledWith("no-access");
  });

  it("distinguishes an unavailable allow-list from a confirmed non-member and logs the error", () => {
    const error = { code: "permission-denied" };
    observeAuth()({ uid: "admin" });
    mocks.listen.mock.calls[0][3](error);
    expect(mocks.status).toHaveBeenLastCalledWith("check-failed");
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith("listener_failed", "dashboard-access", error);
  });

  it("keeps a signed-out state when a previous membership callback fires", () => {
    const stopMembership = vi.fn();
    mocks.listen.mockReturnValue(stopMembership);
    const authChanged = observeAuth();
    authChanged({ uid: "admin" });
    authChanged(null);
    mocks.listen.mock.calls[0][2](membership({ uids: ["admin"] }));
    expect(stopMembership).toHaveBeenCalledOnce();
    expect(mocks.status).toHaveBeenLastCalledWith("signed-out");
  });

  it("stays in loading when a cached snapshot arrives before server verification while online", () => {
    observeAuth()({ uid: "admin" });
    const update = mocks.listen.mock.calls[0][2];
    const confirmed = membership({ uids: ["admin"] });
    const cached = { ...confirmed, metadata: { ...confirmed.metadata, fromCache: true } };
    vi.stubGlobal("navigator", { onLine: true });
    try {
      update(cached);
      expect(mocks.status).not.toHaveBeenCalledWith("check-failed");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves an already verified editor while offline without trusting an initial cached membership", () => {
    observeAuth()({ uid: "admin" });
    const update = mocks.listen.mock.calls[0][2];
    const confirmed = membership({ uids: ["admin"] });
    const cached = { ...confirmed, metadata: { ...confirmed.metadata, fromCache: true } };
    vi.stubGlobal("navigator", { onLine: false });
    try {
      update(cached);
      expect(mocks.status).toHaveBeenLastCalledWith("check-failed");
      update(confirmed);
      update(cached);
      expect(mocks.status).toHaveBeenLastCalledWith("admin");
      update(membership({ uids: [] }));
      expect(mocks.status).toHaveBeenLastCalledWith("no-access");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("withdraws access when the server removes the user's membership", () => {
    observeAuth()({ uid: "admin" });
    const update = mocks.listen.mock.calls[0][2];
    update(membership({ uids: ["admin"] }));
    expect(mocks.status).toHaveBeenLastCalledWith("admin");
    update(membership({ uids: ["another-admin"] }));
    expect(mocks.status).toHaveBeenLastCalledWith("no-access");
  });
});
