import type { ReactElement, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { SignOutButton } from "./SignOutButton";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  logDashboardFailure: vi.fn(),
  failed: false,
  busy: false,
  stateIndex: 0,
}));

vi.mock("firebase/auth", () => ({ signOut: mocks.signOut }));
vi.mock("../firebase", () => ({ auth: {} }));
vi.mock("../utils/logDashboardFailure", () => ({ logDashboardFailure: mocks.logDashboardFailure }));
vi.mock("react", () => ({
  useState: () => {
    const key = mocks.stateIndex++ === 0 ? "failed" : "busy";
    return [mocks[key], (value: boolean) => { mocks[key] = value; }];
  },
}));

function renderButton() {
  mocks.stateIndex = 0;
  return SignOutButton({ className: "" }).props.children as [
    ReactNode,
    ReactElement<{ onClick: () => void; disabled: boolean }>,
  ];
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.failed = false;
  mocks.busy = false;
});

it("shows the logout failure and logs it when Firebase leaves the session active", async () => {
  const error = { code: "auth/internal-error" };
  mocks.signOut.mockRejectedValueOnce(error);
  renderButton()[1].props.onClick();

  await vi.waitFor(() => {
    const [alert, button] = renderButton();
    expect(alert).toMatchObject({
      props: { role: "alert", children: "Couldn't log out. Check your connection and try again." },
    });
    expect(button.props.disabled).toBe(false);
  });
  expect(mocks.logDashboardFailure).toHaveBeenCalledExactlyOnceWith("save_failed", "dashboard-sign-out", error);
});
