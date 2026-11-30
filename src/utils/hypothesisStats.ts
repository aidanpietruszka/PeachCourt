import { CROWD_RANGE_MINS, rangeFromCount } from "./crowdRange.ts";
import { checkInMethod, mean, median, percent, type ExportEvent, type Participant, type StatRow } from "./exportStats.ts";

const variants = ["auto_on", "auto_off"] as const;
const sources = ["push", "banner", "inbox"] as const;
const minute = 60_000;
const eventOrder: Record<string, number> = {
  app_opened: 0,
  permission_notifications: 1,
  match_posted: 2,
  alert_created: 3,
  notification_opened: 4,
  match_joined: 5,
  game_left: 6,
  player_removed: 7,
  host_changed: 8,
  game_deleted: 9,
};

export function hypothesisStats(participants: Participant[], input: ExportEvent[]) {
  const events = [...input].sort(
    (a, b) => a.timestamp - b.timestamp || (eventOrder[a.eventName] ?? 99) - (eventOrder[b.eventName] ?? 99),
  );
  const groups = variants.map((variant) => {
    const members = participants.filter((player) => player.variant === variant);
    const eligible = members.filter((player) => player.locationEnabled === true);
    const ids = new Set(eligible.map((player) => player.id));
    const activity = events.filter((event) => ids.has(event.participant) && event.priorState !== true);
    const checkins = activity.filter((event) => checkInMethod(event) !== null);
    const active = new Set(activity.filter((event) => event.eventName === "app_opened" || event.eventName === "check_in").map((event) => event.participant)).size;
    const switches = activity.filter((event) => event.eventName === "auto_checkin_changed" && event.cause === "user" && typeof event.wasOn === "boolean" && typeof event.isOn === "boolean" && event.wasOn !== event.isOn && event.wasOn === (variant === "auto_on"));
    const changed = (source: string) => new Set(switches.filter((event) => event.source === source).map((event) => event.participant)).size;
    return {
      variant, total: members.length, players: eligible.length,
      autoOn: eligible.filter((player) => player.autoCheckin === true).length,
      perActive: active ? checkins.length / active : null,
      autoShare: percent(checkins.filter((event) => checkInMethod(event) === "auto").length, checkins.length),
      onboarding: changed("onboarding"), settings: changed("settings"),
    };
  });
  const accuracy = (["All", ...variants] as const).map((variant) => {
    const ids = new Set(participants.filter((player) => player.locationEnabled === true && (
      variant === "All" ? variants.some((group) => player.variant === group) : player.variant === variant
    )).map((player) => player.id));
    const visits = events.filter((event) => event.eventName === "in_person_count" && (variant === "All" || event.variant === variant));
    const differences = visits.flatMap(({ appPlayerCount, playerCount }) =>
      typeof appPlayerCount === "number" && appPlayerCount > 0 && typeof playerCount === "number"
        ? [Math.abs(CROWD_RANGE_MINS.indexOf(rangeFromCount(appPlayerCount)) - CROWD_RANGE_MINS.indexOf(rangeFromCount(playerCount)))]
        : [],
    );
    const ratings = events.flatMap((event) => event.eventName === "trust_rating" && ids.has(event.participant) &&
      typeof event.rating === "number" && event.rating >= 1 && event.rating <= 5 ? [event.rating] : []);
    return {
      variant, visits: visits.length, compared: differences.length, noReports: visits.length - differences.length,
      same: differences.filter((value) => value === 0).length,
      offOne: differences.filter((value) => value === 1).length,
      offMore: differences.filter((value) => value >= 2).length,
      rating: mean(ratings), ratings: ratings.length,
      skipped: events.filter((event) => event.eventName === "trust_skipped" && ids.has(event.participant)).length,
    };
  });
  const posts = new Map<string, ExportEvent>();
  const activityByGame = new Map<string, ExportEvent[]>();
  for (const event of events) {
    if (typeof event.matchId !== "string") continue;
    if (event.eventName === "match_posted" && !posts.has(event.matchId)) posts.set(event.matchId, event);
    if (["match_joined", "game_left", "player_removed", "host_changed", "game_deleted"].includes(event.eventName)) {
      const activity = activityByGame.get(event.matchId) ?? [];
      activity.push(event);
      activityByGame.set(event.matchId, activity);
    }
  }
  const firstJoins: number[] = [];
  let filled = 0;
  for (const [matchId, post] of posts) {
    const candidates = activityByGame.get(matchId) ?? [];
    const start = typeof post.startAt === "number" ? post.startAt :
      candidates.find((event) => typeof event.startAt === "number")?.startAt;
    const capacity = typeof post.spotsTotal === "number" && post.spotsTotal > 0 ? post.spotsTotal : Infinity;
    const players = new Set<string>();
    let unknownDepartures = 0;
    let first: number | undefined;
    let peak = 0;
    for (const event of candidates) {
      if (event.timestamp < post.timestamp) continue;
      if ((typeof start === "number" && event.timestamp >= start) || event.eventName === "game_deleted") break;
      if (event.eventName === "match_joined") {
        first ??= event.timestamp;
        players.add(event.participant);
        const size = typeof event.joinedPlayers === "number"
          ? event.joinedPlayers : Math.max(0, players.size - unknownDepartures);
        peak = Math.max(peak, size);
      } else if (event.eventName === "game_left") {
        players.delete(event.participant);
      } else if (players.size > unknownDepartures) {
        unknownDepartures++;
      }
    }
    if (first !== undefined) firstJoins.push((first - post.timestamp) / minute);
    if (peak >= capacity) filled++;
  }
  const games = {
    total: posts.size, within30: firstJoins.filter((value) => value <= 30).length,
    within60: firstJoins.filter((value) => value <= 60).length,
    beforeStart: firstJoins.length, never: posts.size - firstJoins.length,
    medianMinutes: median(firstJoins), filled,
  };
  const push = ["Push on", "Push off"].map((label) => ({ label, joins: 0, push: 0, banner: 0, inbox: 0, sent: 0, opened: 0, joined: 0 }));
  const eligible = new Map<string, boolean>();
  const granted = new Map<string, boolean>();
  const hasGrantedEvent = new Set(
    events.filter((event) => event.eventName === "permission_notifications" && event.granted === true).map((event) => event.participant),
  );
  const profileGranted = new Set(
    participants.filter((player) => player.notificationsEnabled === true && !hasGrantedEvent.has(player.id)).map((player) => player.id),
  );
  const alerts = new Map<string, { cohort: number; matchId: unknown; opened: boolean; joined: boolean }>();
  const pendingOpens = new Set<string>();
  const keys = new Map<string, Set<string>>();
  const markOpened = (id: string, alertKey: string, alert: { cohort: number; matchId: unknown; opened: boolean; joined: boolean }) => {
    if (alert.opened) return;
    alert.opened = true;
    push[alert.cohort].opened++;
    if (typeof alert.matchId !== "string") return;
    const key = JSON.stringify([id, alert.matchId]);
    const opened = keys.get(key) ?? new Set<string>();
    opened.add(alertKey);
    keys.set(key, opened);
  };
  for (const event of events) {
    const id = event.participant;
    if (event.eventName === "app_opened") {
      eligible.set(id, event.platform === "android" || (event.platform === "ios" && event.displayMode === "standalone"));
    }
    if (event.eventName === "permission_notifications") granted.set(id, event.granted === true || profileGranted.has(id));
    const cohort = eligible.get(id) && (granted.get(id) ?? profileGranted.has(id)) ? 0 : 1;
    const alertKey = typeof event.alertId === "string" ? JSON.stringify([id, event.alertId]) : null;
    if (event.eventName === "alert_created" && event.alertType === "new_game" && alertKey && !alerts.has(alertKey)) {
      const alert = { cohort, matchId: event.matchId, opened: false, joined: false };
      push[cohort].sent++;
      alerts.set(alertKey, alert);
      if (pendingOpens.delete(alertKey)) markOpened(id, alertKey, alert);
    }
    if (event.eventName === "notification_opened" && alertKey) {
      const alert = alerts.get(alertKey);
      if (alert) markOpened(id, alertKey, alert);
      else pendingOpens.add(alertKey);
    }
    if (event.eventName === "match_joined") {
      push[cohort].joins++;
      for (const source of sources) if (event.joinSource === source) push[cohort][source]++;
      for (const key of keys.get(JSON.stringify([id, event.matchId])) ?? []) {
        const alert = alerts.get(key)!;
        if (!alert.joined) {
          alert.joined = true;
          push[alert.cohort].joined++;
        }
      }
    }
  }
  const noGroup = participants.filter((player) => !variants.some((variant) => player.variant === variant)).length;
  return { groups, noGroup, accuracy, games, push };
}

export function hypothesisSummary(result: ReturnType<typeof hypothesisStats>): StatRow[] {
  const rows: StatRow[] = [];
  const append = (section: string, metrics: Record<string, number | null>, n: number) => {
    for (const [metric, value] of Object.entries(metrics)) rows.push({ section, metric, value, n });
  };
  append("Q1", { "No group": result.noGroup }, result.noGroup);
  for (const { variant, total, players, autoOn, perActive, autoShare, onboarding, settings } of result.groups) {
    append(`Q1 ${variant}`, { players, autoOn, perActive, autoShare }, players);
    append(`A/B switches ${variant}`, { total, players, onboarding, settings, autoOn }, players);
  }
  for (const { variant, ...metrics } of result.accuracy) append(`Q2 ${variant}`, metrics, metrics.visits);
  append("Q3", result.games, result.games.total);
  for (const { label, ...metrics } of result.push) append(`Q4 ${label}`, metrics, metrics.joins);
  for (const row of result.push) append(`Q4 ${row.label} conversion`, {
    "Opened (%)": percent(row.opened, row.sent), "Joined that game (%)": percent(row.joined, row.sent),
  }, row.sent);
  return rows;
}
