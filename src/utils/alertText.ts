import type { Timestamp } from "firebase/firestore";
import type { Alert } from "../services/AlertService";

const TZ = "America/New_York";

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function toDate(ts: Timestamp | undefined): Date | null {
  return ts ? ts.toDate() : null;
}

export function formatGameTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TZ,
  });
}

export function formatGameDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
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

export function alertTitle(a: Alert): string {
  const fmt = a.gameFormat ? titleCase(a.gameFormat) : "a game";
  const venue = a.gameCourtName ?? "a court";
  switch (a.type) {
    case "new_game":
      return `New ${a.gameFormat ?? "game"} game at ${a.gameCourtName ?? "a court"}`;
    case "game_reminder":
      return "Starts in 1 hour";
    case "new_message":
      return `${a.actorName ?? "Someone"} in ${fmt} · ${venue}`;
    case "player_joined":
      return `${a.actorName ?? "Someone"} joined your game`;
    case "player_left":
      return `${a.actorName ?? "Someone"} left your game`;
    case "player_removed":
      return "You were removed from a game";
    case "host_transferred":
      return "You're the new host";
    case "game_deleted": {
      const date = toDate(a.gameStartAt);
      return date
        ? `${a.actorName ?? "Host"} cancelled ${
            a.gameFormat ? titleCase(a.gameFormat) : "the game"
          } at ${formatGameTime(date)}`
        : `${a.actorName ?? "Host"} cancelled the game`;
    }
  }
}

export function alertBody(a: Alert, now: Date = new Date()): string {
  const sport = a.gameSport ? titleCase(a.gameSport) : "";
  const venue = a.gameCourtName ?? "";
  const fmt = a.gameFormat ? titleCase(a.gameFormat) : "";
  const date = toDate(a.gameStartAt);
  switch (a.type) {
    case "new_game": {
      const skill =
        a.gameSkill != null && a.gameSkill !== "any"
          ? (a.gameSkill as number).toFixed(1)
          : "";
      return [
        sport,
        skill,
        date ? formatGameWhen(date, now) : "",
        a.spotsOpen != null
          ? `${a.spotsOpen} spot${a.spotsOpen === 1 ? "" : "s"} open`
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "game_reminder":
      return [`${fmt} at ${venue}`.trim(), date ? formatGameTime(date) : ""]
        .filter(Boolean)
        .join(" · ");
    case "player_joined":
      return [
        `${fmt} at ${venue}`.trim(),
        a.playerCount != null && a.spotsTotal != null
          ? `${a.playerCount} of ${a.spotsTotal} spots filled`
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
    case "game_deleted":
      return [venue, date ? formatGameDate(date) : ""].filter(Boolean).join(" · ");
    case "player_removed":
      return `${a.actorName ?? "Host"}'s ${fmt.toLowerCase()} at ${venue}`.trim();
    default:
      return `${fmt} at ${venue}`.trim();
  }
}
