import { Timestamp } from "firebase-admin/firestore";

export async function recordAlertCreated(
  alertId: string,
  alert: Record<string, unknown> | undefined,
  create: (id: string, event: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  if (!alert) return;
  try {
    await create(`alert_created_${alertId}`, {
      eventName: "alert_created",
      uid: alert.recipientUid,
      alertType: alert.type,
      alertId,
      matchId: alert.gameId ?? null,
      timestamp: alert.createdAt ?? Timestamp.now(),
    });
  } catch (error) {
    if (!(typeof error === "object" && error && "code" in error && error.code === 6)) throw error;
  }
}
