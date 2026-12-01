import { ALERT_SETTING, alertTypeEnabled } from "./alertDefaults";
import type { SystemErrorEntry } from "./systemHealth";

export { ALERT_SETTING, alertTypeEnabled };

export type AlertDoc = {
  recipientUid: string;
  type: string;
  gameId?: string;
  gameCourtId?: string;
  gameSport?: string;
  gameFormat?: string;
  gameCourtName?: string;
  actorName?: string;
  hostName?: string;
  spotsOpen?: number;
  gameStartAt?: { toDate: () => Date } | Date;
  gameSkill?: number | "any";
  playerCount?: number;
  spotsTotal?: number;
};

const TZ = "America/New_York";

function startAtDate(alert: AlertDoc): Date | null {
  const raw = alert.gameStartAt;
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  if (typeof raw.toDate === "function") return raw.toDate();
  return null;
}

export function formatGameTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TZ,
  });
}

function nyDateKey(date: Date): string {
  return date.toLocaleDateString("en-US", { timeZone: TZ });
}

export function formatGameWhen(date: Date, now: Date): string {
  const time = formatGameTime(date);
  const dayKey = nyDateKey(date);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  if (dayKey === nyDateKey(now)) return `Today ${time}`;
  if (dayKey === nyDateKey(tomorrow)) return `Tomorrow ${time}`;
  return `${formatGameDate(date)} ${time}`;
}

export function formatGameDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: TZ,
  });
}

function spotsText(spotsOpen: number): string {
  return `${spotsOpen} spot${spotsOpen === 1 ? "" : "s"} open`;
}

export type PushMessage = {
  title: string;
  body: string;
  data: Record<string, string>;
};

export type SendResult = {
  results: Array<{ success: boolean; invalidToken?: boolean; errorCode?: string }>;
};

export type PushDeps = {
  getUser: (uid: string) => Promise<Record<string, unknown> | null>;
  getTokens: (uid: string) => Promise<string[]>;
  sendPush: (tokens: string[], message: PushMessage) => Promise<SendResult>;
  logEvent: (data: Record<string, unknown>) => Promise<void>;
  deleteToken: (uid: string, token: string) => Promise<void>;
  logSystemError?: (entry: SystemErrorEntry) => Promise<void>;
};

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function pushTitle(alert: AlertDoc): string {
  switch (alert.type) {
    case "new_game":
      return `New ${alert.gameFormat ?? "game"} game at ${alert.gameCourtName ?? "a court"}`;
    case "game_reminder":
      return "Starts in 1 hour";
    case "new_message":
      return `${alert.actorName ?? "Someone"} in ${alert.gameFormat ? titleCase(alert.gameFormat) : "a game"} · ${alert.gameCourtName ?? "a court"}`;
    case "player_joined":
      return `${alert.actorName ?? "Someone"} joined your game`;
    case "player_left":
      return `${alert.actorName ?? "Someone"} left your game`;
    case "player_removed":
      return "You were removed from a game";
    case "host_transferred":
      return "You're the new host";
    case "game_deleted": {
      const date = startAtDate(alert);
      const fmt = alert.gameFormat ? titleCase(alert.gameFormat) : "the game";
      return date
        ? `${alert.actorName ?? "Host"} cancelled ${fmt} at ${formatGameTime(date)}`
        : `${alert.actorName ?? "Host"} cancelled the game`;
    }
    default:
      return "PeachCourt";
  }
}

export function pushBody(alert: AlertDoc, now: Date = new Date()): string {
  const sport = alert.gameSport ? titleCase(alert.gameSport) : "";
  const venue = alert.gameCourtName ?? "";
  const fmt = alert.gameFormat ? titleCase(alert.gameFormat) : "";
  const date = startAtDate(alert);
  switch (alert.type) {
    case "new_game": {
      const skill =
        alert.gameSkill != null && alert.gameSkill !== "any"
          ? (alert.gameSkill as number).toFixed(1)
          : "";
      const parts = [
        sport,
        skill,
        date ? formatGameWhen(date, now) : "",
        alert.spotsOpen != null ? spotsText(alert.spotsOpen) : "",
      ].filter(Boolean);
      return parts.join(" · ");
    }
    case "game_reminder": {
      const parts = [
        `${fmt} at ${venue}`.trim(),
        date ? formatGameTime(date) : "",
        alert.playerCount != null && alert.spotsTotal != null
          ? `${alert.playerCount} of ${alert.spotsTotal} players`
          : "",
      ].filter(Boolean);
      return parts.join(" · ");
    }
    case "player_joined": {
      const parts = [
        `${fmt} at ${venue}`.trim(),
        alert.playerCount != null && alert.spotsTotal != null
          ? `${alert.playerCount} of ${alert.spotsTotal} spots filled`
          : "",
      ].filter(Boolean);
      return parts.join(" · ");
    }
    case "game_deleted":
      return [venue, date ? formatGameDate(date) : ""].filter(Boolean).join(" · ");
    case "player_removed":
      return `${alert.actorName ?? "Host"}'s ${fmt.toLowerCase()} at ${venue}`.trim();
    default:
      return `${fmt} at ${venue}`.trim();
  }
}

export function buildPushMessage(alert: AlertDoc): PushMessage {
  return {
    title: pushTitle(alert),
    body: pushBody(alert),
    data: {
      type: alert.type,
      gameId: alert.gameId ?? "",
      gameCourtId: alert.gameCourtId ?? "",
    },
  };
}

export async function sendAlertPush(
  alert: AlertDoc,
  deps: PushDeps,
): Promise<void> {
  const profile = await deps.getUser(alert.recipientUid);
  if (!profile) return;
  if (profile.notificationsEnabled === false) return;
  if (!alertTypeEnabled(alert.type, profile)) return;

  const tokens = await deps.getTokens(alert.recipientUid);
  if (tokens.length === 0) return;

  const logFailure = async (code: string, tokenRemoved: boolean, createdAt: Date) => {
    try {
      await deps.logSystemError?.({ functionName: "sendAlertPush", kind: "push_failed", code, tokenRemoved, createdAt });
    } catch (error) {
      console.error("Failed to record push health", error instanceof Error ? error.name : "unknown");
    }
  };
  const result = await deps.sendPush(tokens, buildPushMessage(alert)).catch(async (error: unknown) => {
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code : "send-failed";
    await logFailure(code, false, new Date());
    throw error;
  });
  const now = new Date();
  await Promise.all(
    result.results.map(async (r, index) => {
      if (r.success) return;
      let tokenRemoved = false;
      try {
        if (r.invalidToken) {
          await deps.deleteToken(alert.recipientUid, tokens[index]);
          tokenRemoved = true;
        }
      } finally {
        await logFailure(r.errorCode || (r.invalidToken ? "invalid-token" : "send-failed"), tokenRemoved, now);
      }
    }),
  );

  await deps.logEvent({
    eventName: "notification_sent",
    uid: alert.recipientUid,
    matchId: alert.gameId ?? null,
    alertType: alert.type,
    timestamp: new Date(),
  });
}
