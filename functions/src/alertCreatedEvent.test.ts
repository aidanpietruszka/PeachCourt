import { expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { recordAlertCreated } from "./alertCreatedEvent";

it.each(["new_game", "game_reminder", "new_message", "player_joined", "player_left", "player_removed", "host_transferred", "game_deleted"])(
  "records one event for %s independently of push delivery",
  async (type) => {
    const create = vi.fn();
    await recordAlertCreated("alert-1", { type, recipientUid: "recipient", gameId: "match" }, create);
    expect(create).toHaveBeenCalledExactlyOnceWith("alert_created_alert-1", expect.objectContaining({
      eventName: "alert_created", uid: "recipient", alertType: type, matchId: "match",
    }));
  },
);

it("writes nothing without an alert document", async () => {
  const create = vi.fn();
  await recordAlertCreated("missing", undefined, create);
  expect(create).not.toHaveBeenCalled();
});

it("uses a stable create-only event ID when delivery is retried", async () => {
  const stored = new Set<string>();
  const create = vi.fn(async (id: string) => {
    if (stored.has(id)) throw Object.assign(new Error("Already exists"), { code: 6 });
    stored.add(id);
  });
  const alert = { type: "new_game", recipientUid: "recipient" };
  await recordAlertCreated("alert-1", alert, create);
  await recordAlertCreated("alert-1", alert, create);
  expect([...stored]).toEqual(["alert_created_alert-1"]);
});

it("preserves alert creation time and counts distinct alerts for the same recipient", async () => {
  const firstCreatedAt = Timestamp.fromDate(new Date("2026-11-30T04:59:59.999Z"));
  const secondCreatedAt = Timestamp.fromDate(new Date("2026-11-30T05:00:00.000Z"));
  const create = vi.fn().mockResolvedValue(undefined);
  const alert = { recipientUid: "recipient", type: "new_game", gameId: "match" };

  await recordAlertCreated("alert-1", { ...alert, createdAt: firstCreatedAt }, create);
  await recordAlertCreated("alert-2", { ...alert, createdAt: secondCreatedAt }, create);

  expect(create.mock.calls).toEqual([
    ["alert_created_alert-1", {
      eventName: "alert_created", uid: "recipient", alertType: "new_game", matchId: "match", alertId: "alert-1", timestamp: firstCreatedAt,
    }],
    ["alert_created_alert-2", {
      eventName: "alert_created", uid: "recipient", alertType: "new_game", matchId: "match", alertId: "alert-2", timestamp: secondCreatedAt,
    }],
  ]);
});
