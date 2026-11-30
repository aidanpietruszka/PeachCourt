import { describe, expect, it } from "vitest";
import { dashboardError } from "./dashboardError";

describe("dashboardError", () => {
  it("U-316 returns a human message that never contains error.message or error.code", () => {
    const err = new Error("Firebase: Error (auth/wrong-password).");
    (err as unknown as Record<string, string>).code = "auth/wrong-password";
    const result = dashboardError("log in");
    expect(result).not.toContain(err.message);
    expect(result).not.toContain((err as unknown as Record<string, string>).code);
    expect(result).toBe("Couldn't log in. Check your connection and try again.");
  });

  it("U-317 message uses the action name verbatim", () => {
    expect(dashboardError("save the team account")).toBe(
      "Couldn't save the team account. Check your connection and try again.",
    );
  });
});
