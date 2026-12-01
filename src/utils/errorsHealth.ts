import { atlantaMidnight, selectParticipantIds, selectUsage, type UsageEvent, type UsagePerson } from "./usageStats.ts";

const DAY = 86_400_000;
const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

export type ErrorRangeDays = 1 | 7 | 30;

export interface ClientErrorRecord {
  type: string;
  screen: string;
  device: string;
  browser: string;
  appVersion: string;
  code: string;
  message: string;
  uid: string | null;
  createdAt: number;
}

export interface SystemErrorRecord {
  functionName: string;
  kind: string;
  code: string;
  tokenRemoved: boolean;
  createdAt: number;
}

export interface SystemHealthRecord {
  lastRunAt: number;
  status: string;
  error: string | null;
}

export interface ErrorsHealthInput {
  people: UsagePerson[];
  events: UsageEvent[];
  teamUids: Iterable<string>;
  clientErrors: ClientErrorRecord[];
  systemErrors: SystemErrorRecord[];
  systemHealth: Record<string, SystemHealthRecord | undefined>;
  days: ErrorRangeDays;
  now: number;
}

export const ERROR_TYPE_LABELS: Record<string, string> = {
  listener_failed: "Live data couldn't load",
  save_failed: "Save failed",
  push_token_failed: "Push token failed",
  sign_in_failed: "Sign-in failed",
  unexpected: "Unexpected error",
};

const JOBS = [
  { id: "deleteExpiredChatsCron", label: "Delete expired chats", runs: "Every 15 min" },
  { id: "gameRemindersCron", label: "Send game reminders", runs: "Every 15 min" },
] as const;

export function errorTypeLabel(type: string) {
  return ERROR_TYPE_LABELS[type] ?? type;
}

export function errorScreenLabel(screen: string) {
  if (screen === "/courts") return "Courts";
  if (screen.startsWith("/courts/")) return "Court detail";
  if (screen === "/onboarding") return "Onboarding";
  if (screen === "/" || screen === "/login" || screen === "/signup" || screen === "/welcome") return "Log in";
  if (screen === "/chats" || screen.startsWith("/chats/")) return "Game chat";
  if (screen === "/settings") return "Settings";
  if (screen === "/profile" || screen === "/profile/edit") return "Profile";
  if (screen === "/notifications") return "Notifications";
  if (screen === "/activity") return "Activity";
  return screen || "Other";
}

export function errorDeviceLabel(device: string, browser: string) {
  if (device === "iPhone" && browser === "Home Screen") return "iPhone · Home Screen app";
  if (device && browser) return `${device} · ${browser}`;
  return device || browser || "—";
}

export function buildErrorsHealth({
  people,
  events,
  teamUids,
  clientErrors,
  systemErrors,
  systemHealth,
  days,
  now,
}: ErrorsHealthInput) {
  const team = new Set(teamUids);
  const start = days === 1
    ? now - DAY
    : atlantaMidnight(new Date(Date.parse(dateKey.format(now)) - (days - 1) * DAY).toISOString().slice(0, 10));
  const previousStart = days === 1 ? start - DAY :
    atlantaMidnight(new Date(Date.parse(dateKey.format(start)) - days * DAY).toISOString().slice(0, 10));
  const inWindow = (timestamp: number, from: number, to: number, inclusiveEnd = true) =>
    Number.isFinite(timestamp) && timestamp >= from && (inclusiveEnd ? timestamp <= to : timestamp < to);

  const playerErrors = clientErrors.filter((entry) => entry.appVersion !== "dashboard" && (!entry.uid || !team.has(entry.uid)));
  const current = playerErrors.filter((entry) => inWindow(entry.createdAt, start, now));
  const previous = playerErrors.filter((entry) => inWindow(entry.createdAt, previousStart, start, false));

  const weeklyActive = selectUsage(people, events, team, "all", 7, now).stats.weeklyActive;
  const participantIds = selectParticipantIds(people, events, team, "all", days === 1 ? 3 : days, now, start);

  const affected = new Set(current.flatMap((entry) => (typeof entry.uid === "string" && entry.uid && !team.has(entry.uid) ? [entry.uid] : [])));

  const typeCounts = new Map<string, { count: number; players: Set<string>; lastSeen: number; screens: Map<string, number> }>();
  const screenCounts = new Map<string, { iphoneHomeScreen: number; iphoneSafari: number; android: number; total: number }>();
  const dailyMap = new Map<string, number>();

  const firstDay = Date.parse(dateKey.format(start));
  const lastDay = Date.parse(dateKey.format(now));
  for (let time = firstDay; time <= lastDay; time += DAY) {
    dailyMap.set(new Date(time).toISOString().slice(0, 10), 0);
  }

  for (const entry of current) {
    const typeGroup = typeCounts.get(entry.type) ?? {
      count: 0,
      players: new Set<string>(),
      lastSeen: -Infinity,
      screens: new Map<string, number>(),
    };
    typeGroup.count++;
    if (typeof entry.uid === "string" && entry.uid && !team.has(entry.uid)) typeGroup.players.add(entry.uid);
    typeGroup.lastSeen = Math.max(typeGroup.lastSeen, entry.createdAt);
    const screenName = errorScreenLabel(entry.screen);
    typeGroup.screens.set(screenName, (typeGroup.screens.get(screenName) ?? 0) + 1);
    typeCounts.set(entry.type, typeGroup);

    const screenGroup = screenCounts.get(screenName) ?? { iphoneHomeScreen: 0, iphoneSafari: 0, android: 0, total: 0 };
    screenGroup.total++;
    if (entry.device === "iPhone" && entry.browser === "Home Screen") screenGroup.iphoneHomeScreen++;
    else if (entry.device === "iPhone") screenGroup.iphoneSafari++;
    else if (entry.device === "Android") screenGroup.android++;
    screenCounts.set(screenName, screenGroup);

    const day = dateKey.format(entry.createdAt);
    dailyMap.set(day, (dailyMap.get(day) ?? 0) + 1);
  }

  const byType = [...typeCounts.entries()]
    .map(([type, info]) => {
      const topScreen = [...info.screens.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "Other";
      return {
        type,
        label: errorTypeLabel(type),
        count: info.count,
        players: info.players.size,
        lastSeen: info.lastSeen,
        topScreen,
      };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const byScreenDevice = [...screenCounts.entries()]
    .map(([screen, counts]) => ({ screen, ...counts }))
    .sort((a, b) => b.total - a.total || a.screen.localeCompare(b.screen));

  const sortedLatest = [...current].sort((a, b) => b.createdAt - a.createdAt);
  const newest = sortedLatest[0] ?? null;

  const latest = sortedLatest.map((entry) => ({
    timestamp: entry.createdAt,
    type: entry.type,
    typeLabel: errorTypeLabel(entry.type),
    screen: entry.screen,
    screenLabel: errorScreenLabel(entry.screen),
    deviceLabel: errorDeviceLabel(entry.device, entry.browser),
    codeAndMessage: [entry.code, entry.message].filter(Boolean).join(": ") || "—",
    player: typeof entry.uid === "string" && entry.uid
      ? participantIds.get(entry.uid) ?? "—"
      : "—",
  }));

  const healthStart = now - DAY;
  const recentSystemErrors = systemErrors.filter((entry) => inWindow(entry.createdAt, healthStart, now));
  const recentEvents = events.filter((event) => !team.has(event.uid) && inWindow(event.timestamp, healthStart, now));

  return {
    summary: {
      total: current.length,
      previousTotal: previous.length,
      delta: current.length - previous.length,
      playersAffected: affected.size,
      weeklyActive,
      mostCommonType: byType[0]?.type ?? null,
      mostCommonLabel: byType[0]?.label ?? "None",
      mostCommonCount: byType[0]?.count ?? 0,
      mostCommonScreen: byType[0]?.topScreen ?? null,
      lastError: newest
        ? { timestamp: newest.createdAt, deviceLabel: errorDeviceLabel(newest.device, newest.browser) }
        : null,
    },
    daily: [...dailyMap.entries()].map(([day, count]) => ({ day, count })),
    byType,
    byScreenDevice,
    latest,
    health: {
      functionErrors: recentSystemErrors.filter((entry) => entry.kind === "function_error").length,
      pushFailed: recentSystemErrors.filter((entry) => entry.kind === "push_failed").length,
      tokensRemoved: recentSystemErrors.filter((entry) => entry.kind === "push_failed" && entry.tokenRemoved).length,
      overlapBlocked: recentEvents.filter((event) => event.eventName === "game_overlap_blocked").length,
      wrongCourtUndone: recentEvents.filter((event) => event.eventName === "confirm_no").length,
      jobs: JOBS.map(({ id, label, runs }) => {
        const record = systemHealth[id];
        return {
          id,
          label,
          runs,
          lastRunAt: record && Number.isFinite(record.lastRunAt) ? record.lastRunAt : null,
          status: record?.status === "ok" || record?.status === "error" ? record.status : "unknown",
          error: record?.error ?? null,
        };
      }),
    },
  };
}
