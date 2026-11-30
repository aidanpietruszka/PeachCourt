import { describe, expect, it } from "vitest";
import { alertTitle, alertBody } from "./alertText";
import type { Alert } from "../services/AlertService";

const START = new Date("2026-10-25T22:00:00Z");
const SAME_DAY = new Date("2026-10-25T12:00:00Z");
const DAY_BEFORE = new Date("2026-10-24T12:00:00Z");

function ts(date: Date) {
  return { toDate: () => date } as Alert["gameStartAt"];
}

function alert(overrides: Partial<Alert>): Alert {
  return {
    id: "a1",
    recipientUid: "u1",
    type: "new_game",
    read: false,
    createdAt: ts(SAME_DAY)!,
    ...overrides,
  } as Alert;
}

describe("alertText", () => {
  it("U-309 new_game title and body with skill, time and plural spots", () => {
    const a = alert({
      type: "new_game",
      gameCourtName: "Bitsy Grant Tennis Center",
      gameSport: "pickleball",
      gameFormat: "doubles",
      gameSkill: 3,
      gameStartAt: ts(START),
      spotsOpen: 2,
    });
    expect(alertTitle(a)).toBe("New doubles game at Bitsy Grant Tennis Center");
    expect(alertBody(a, SAME_DAY)).toBe(
      "Pickleball · 3.0 · Today 6:00 PM · 2 spots open",
    );
  });

  it("U-310 new_game omits skill for any-level and uses singular spot and Tomorrow", () => {
    const a = alert({
      type: "new_game",
      gameCourtName: "Grove Park",
      gameSport: "tennis",
      gameFormat: "singles",
      gameSkill: "any",
      gameStartAt: ts(START),
      spotsOpen: 1,
    });
    expect(alertBody(a, DAY_BEFORE)).toBe("Tennis · Tomorrow 6:00 PM · 1 spot open");
  });

  it("U-311 reminder body shows the time (inbox/banner form, no player count)", () => {
    expect(
      alertBody(
        alert({
          type: "game_reminder",
          gameFormat: "doubles",
          gameCourtName: "Bitsy Grant",
          gameStartAt: ts(START),
        }),
      ),
    ).toBe("Doubles at Bitsy Grant · 6:00 PM");
  });

  it("U-312 player_joined body shows spots filled", () => {
    expect(
      alertBody(
        alert({
          type: "player_joined",
          actorName: "Jordan T.",
          gameFormat: "singles",
          gameCourtName: "Grove Park",
          playerCount: 2,
          spotsTotal: 2,
        }),
      ),
    ).toBe("Singles at Grove Park · 2 of 2 spots filled");
  });

  it("U-313 game_deleted title and body show cancel time and date", () => {
    const a = alert({
      type: "game_deleted",
      actorName: "Alex M.",
      gameFormat: "doubles",
      gameCourtName: "Peters Parking Deck",
      gameStartAt: ts(START),
    });
    expect(alertTitle(a)).toBe("Alex M. cancelled Doubles at 6:00 PM");
    expect(alertBody(a)).toBe("Peters Parking Deck · Oct 25");
  });

  it("U-314 new_message title names the game", () => {
    expect(
      alertTitle(
        alert({
          type: "new_message",
          actorName: "Priya K.",
          gameFormat: "singles",
          gameCourtName: "Candler Park",
        }),
      ),
    ).toBe("Priya K. in Singles · Candler Park");
  });

  it("U-315 missing optional fields do not crash", () => {
    expect(alertBody(alert({ type: "new_game" }))).toBe("");
    expect(alertTitle(alert({ type: "game_deleted" }))).toBe(
      "Host cancelled the game",
    );
  });
});
