import { describe, expect, it } from "vitest";
import { playerMessage, KNOWN_PLAYER_MESSAGES } from "./playerMessage";

const CHECK_IN = "Couldn't check in. Check your connection and try again.";

describe("playerMessage", () => {
  it("U-294 passes through a known app condition", () => {
    expect(playerMessage(CHECK_IN, new Error("This game is full."))).toBe(
      "This game is full.",
    );
  });

  it("U-295 passes through every known condition", () => {
    for (const message of KNOWN_PLAYER_MESSAGES) {
      expect(playerMessage(CHECK_IN, new Error(message))).toBe(message);
    }
  });

  it("U-296 returns the fallback for a Firebase-style error", () => {
    const err = Object.assign(new Error("Missing or insufficient permissions."), {
      code: "permission-denied",
    });
    expect(playerMessage(CHECK_IN, err)).toBe(CHECK_IN);
  });

  it("U-297 returns the fallback for an unknown Error message", () => {
    expect(playerMessage(CHECK_IN, new Error("kaboom"))).toBe(CHECK_IN);
  });

  it("U-298 returns the fallback for a non-Error value", () => {
    expect(playerMessage(CHECK_IN, "nope")).toBe(CHECK_IN);
    expect(playerMessage(CHECK_IN, null)).toBe(CHECK_IN);
    expect(playerMessage(CHECK_IN, undefined)).toBe(CHECK_IN);
  });

  it("U-299 keeps the reworded host and match-board messages, not the old text", () => {
    expect(playerMessage(CHECK_IN, new Error("Only the host can do this."))).toBe(
      "Only the host can do this.",
    );
    expect(playerMessage(CHECK_IN, new Error("Sign in to see games."))).toBe(
      "Sign in to see games.",
    );
    expect(playerMessage(CHECK_IN, new Error("You are not the host."))).toBe(
      CHECK_IN,
    );
  });
});
