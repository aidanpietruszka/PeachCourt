import { displayRange } from "../../../src/utils/crowdRange";

const HOUR = 3_600_000;
const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

export interface LiveCheckin {
  id: string;
  uid: string;
  courtId: string;
  active: boolean;
  method?: string;
  checkedInAt: number;
  expiresAt: number;
  playerCount?: number;
}

export interface LiveReport {
  id: string;
  reportedBy: string;
  playerCount: number;
  reportedAt: number;
}

export interface LiveMatch {
  id: string;
  courtId: string;
  hostUid: string;
  startAt: number;
  status: string;
  sport?: string;
  format?: string;
  skillLevel?: string | number;
  spotsTotal?: number;
  playerUids?: string[];
}

export interface LiveEvent {
  uid: string;
  timestamp: number;
  eventName: string;
  matchId?: string;
  alertId?: string;
}

export interface LiveData {
  team: string[];
  checkins: LiveCheckin[];
  reports: LiveReport[];
  matches: LiveMatch[];
  events: LiveEvent[];
}

export function liveActivity(data: LiveData, now: number) {
  const team = new Set(data.team);
  const checkins = data.checkins.filter((row) => row.active && row.expiresAt > now && !team.has(row.uid));
  const reports = data.reports.filter((row) => row.reportedAt <= now && now - row.reportedAt < HOUR && !team.has(row.reportedBy))
    .map((row) => ({ ...row, age: Math.floor((now - row.reportedAt) / 60_000) }));
  const matches = data.matches.filter((row) => !team.has(row.hostUid) && row.startAt + HOUR > now);
  const messages = new Map<string, number>();
  let messagesToday = 0;
  let alertsSent = 0;
  let legacyOpens = 0;
  const openedAlerts = new Set<string>();
  const sentAlerts = new Set<string>();
  const today = dateKey.format(now);
  for (const event of data.events) {
    if (team.has(event.uid) || !Number.isFinite(event.timestamp) || event.timestamp > now) continue;
    const isToday = dateKey.format(event.timestamp) === today;
    if (event.eventName === "chat_message_sent") {
      if (event.matchId) messages.set(event.matchId, (messages.get(event.matchId) ?? 0) + 1);
      if (isToday) messagesToday++;
    }
    if (isToday && event.eventName === "alert_created") {
      alertsSent++;
      if (event.alertId) sentAlerts.add(event.alertId);
    }
    if (event.eventName === "notification_opened") {
      if (isToday && event.alertId) openedAlerts.add(event.alertId);
      else if (isToday) legacyOpens++;
    }
  }

  const games = matches.filter((row) => row.status === "open" && row.startAt >= now)
    .sort((a, b) => a.startAt - b.startAt)
    .map((row) => ({ ...row, messages: messages.get(row.id) ?? 0 }));
  const auto = checkins.filter((row) => row.method === "auto").length;
  return {
    checkins, reports, games, auto, manual: checkins.length - auto,
    soon: games.filter((row) => row.startAt - now <= HOUR).length,
    activeChats: matches.length, messagesToday, alertsSent,
    alertsOpened: openedAlerts.size + legacyOpens,
    alertsOpenedOfTodaySends: [...openedAlerts].filter((id) => sentAlerts.has(id)).length,
  };
}

export function liveRange(count: number) {
  return count === 1 ? "Just 1" : displayRange(count).replace(" players", "");
}

export function liveGameLabel({ format, sport, skillLevel }: LiveMatch) {
  const title = format === "singles" ? "Singles" : format === "doubles" ? "Doubles" : "Game";
  const sportLabel = sport === "tennis" ? "T" : sport === "pickleball" ? "PB" : "";
  const skill = typeof skillLevel === "number" ? skillLevel.toFixed(1) : skillLevel === "any" ? "Any" : "";
  const detail = [sportLabel, skill].filter(Boolean).join(" ");
  return detail ? `${title} · ${detail}` : title;
}
