import { checkInMethod, mean, percent, type ExportEvent, type Participant } from "./exportStats.ts";

export const SPRINT_5_START = Date.parse("2026-11-17T00:00:00-05:00");
const DAY = 86_400_000;
const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const atlantaOffset = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" });

export function atlantaMidnight(day: string) {
  const offset = atlantaOffset.formatToParts(new Date(`${day}T05:00:00Z`)).find((part) => part.type === "timeZoneName")?.value.slice(3);
  return Date.parse(`${day}T00:00:00${offset}`);
}

export function selectParticipantIds(
  people: UsagePerson[],
  rawEvents: UsageEvent[],
  teamUids: Iterable<string>,
  round: TestingRound,
  days: number,
  now: number,
  since = -Infinity,
) {
  const team = new Set(teamUids);
  const end = round === "sprint4" ? Math.min(now, SPRINT_5_START - 1) : now;
  const firstDay = new Date(Date.parse(dateKey.format(end)) - (days - 1) * DAY).toISOString().slice(0, 10);
  const start = Math.max(atlantaMidnight(firstDay), round === "sprint5" ? SPRINT_5_START : -Infinity, since);
  const inRange = (timestamp: number) => Number.isFinite(timestamp) && timestamp >= start && timestamp <= end;
  const selectedEvents = rawEvents.filter((event) => !team.has(event.uid) && inRange(event.timestamp));
  return participantIdsForEvents(profilesIn(people, team), selectedEvents, inRange);
}

function profilesIn(people: UsagePerson[], team: Set<string>) {
  return new Map(people.filter((person) => !team.has(person.uid)).map((person) => [person.uid, person]));
}

function participantIdsForEvents(profiles: Map<string, UsagePerson>, selectedEvents: UsageEvent[], inRange: (timestamp: number) => boolean) {
  const selectedIds = new Set(selectedEvents.map((event) => event.uid));
  for (const person of profiles.values()) {
    if (person.signedUpAt !== null && inRange(person.signedUpAt)) selectedIds.add(person.uid);
  }
  const ordered = [...selectedIds].sort((a, b) =>
    (profiles.get(a)?.signedUpAt ?? Infinity) - (profiles.get(b)?.signedUpAt ?? Infinity) || a.localeCompare(b),
  );
  const width = Math.max(2, String(ordered.length).length);
  return new Map(ordered.map((uid, i) => [uid, `P${String(i + 1).padStart(width, "0")}`]));
}

export type TestingRound = "sprint4" | "sprint5" | "all";
export type UsagePerson = Omit<Participant, "id"> & {
  uid: string;
  onboardingDone?: boolean;
  notificationsEnabled?: boolean | null;
};
export type UsageEvent = {
  [field: string]: unknown;
  uid: string;
  eventName: string;
  timestamp: number;
};

export function selectUsage(
  people: UsagePerson[],
  rawEvents: UsageEvent[],
  teamUids: Iterable<string>,
  round: TestingRound,
  days: number,
  now: number,
  since = -Infinity,
) {
  const team = new Set(teamUids);
  const end = round === "sprint4" ? Math.min(now, SPRINT_5_START - 1) : now;
  const firstDay = new Date(Date.parse(dateKey.format(end)) - (days - 1) * DAY).toISOString().slice(0, 10);
  const start = Math.max(atlantaMidnight(firstDay), round === "sprint5" ? SPRINT_5_START : -Infinity, since);
  const inRange = (timestamp: number) => Number.isFinite(timestamp) && timestamp >= start && timestamp <= end;
  const selectedEvents = rawEvents.filter((event) => !team.has(event.uid) && inRange(event.timestamp));
  const profiles = profilesIn(people, team);
  const ids = participantIdsForEvents(profiles, selectedEvents, inRange);
  const participants = [...ids].map(([uid, id]) => {
    const person = profiles.get(uid);
    return {
      id,
      signedUpAt: person?.signedUpAt ?? null,
      method: person?.method ?? "Unknown",
      variant: person?.variant,
      locationEnabled: person?.locationEnabled,
      autoCheckin: person?.autoCheckin,
      onboardingDone: person?.onboardingDone,
      notificationsEnabled: person?.notificationsEnabled,
    };
  });
  const events: ExportEvent[] = selectedEvents.map(({ uid, ...event }) => ({ ...event, participant: ids.get(uid)! }))
    .sort((a, b) => a.timestamp - b.timestamp);
  const hypothesisEvents = rawEvents.flatMap(({ uid, ...event }): ExportEvent[] => {
    if (team.has(uid)) return inRange(event.timestamp) && event.eventName === "in_person_count"
      ? [{ ...event, participant: "Team" }] : [];
    if (event.eventName === "in_person_count") return [];
    const participant = ids.get(uid);
    const priorState = event.timestamp < start && (event.eventName === "app_opened" || event.eventName === "permission_notifications");
    if (!participant || !(inRange(event.timestamp) || priorState)) return [];
    return [{ ...event, participant, priorState }];
  });
  const named = (name: string) => events.filter((event) => event.eventName === name);
  const checkins = named("check_in");
  const posts = named("match_posted");
  const messages = named("chat_message_sent");
  const opens = named("notification_opened");
  const sends = named("alert_created");
  const appOpens = named("app_opened");
  const active = new Map<string, Set<string>>();
  const checkinsByPlayer = new Map<string, number[]>();
  const daily = new Map<string, { day: string; auto: number; manual: number }>();
  const firstChartDay = Date.parse(dateKey.format(start));
  const lastChartDay = Date.parse(dateKey.format(end));
  for (let time = firstChartDay; time <= lastChartDay; time += DAY) {
    const day = new Date(time).toISOString().slice(0, 10);
    daily.set(day, { day, auto: 0, manual: 0 });
  }
  const windowDays = Math.max(1, daily.size);
  const firstCheckin = new Map<string, number>();
  for (const event of rawEvents) {
    if (event.eventName !== "check_in" || !Number.isFinite(event.timestamp) || event.timestamp > end) continue;
    const id = ids.get(event.uid);
    if (id) firstCheckin.set(id, Math.min(firstCheckin.get(id) ?? Infinity, event.timestamp));
  }
  for (const event of appOpens) {
    const dates = active.get(event.participant) ?? new Set<string>();
    dates.add(dateKey.format(event.timestamp));
    active.set(event.participant, dates);
  }
  for (const event of checkins) {
    const day = dateKey.format(event.timestamp);
    const counts = daily.get(day) ?? { day, auto: 0, manual: 0 };
    counts[checkInMethod(event) ?? "manual"]++;
    daily.set(day, counts);
    const times = checkinsByPlayer.get(event.participant) ?? [];
    times.push(event.timestamp);
    checkinsByPlayer.set(event.participant, times);
  }
  const onboarded = participants.filter((person) => person.onboardingDone);
  const onboardedIds = new Set(onboarded.map((person) => person.id));
  const newPlayers = participants.filter((person) => person.signedUpAt !== null && inRange(person.signedUpAt));
  const ios = appOpens.filter((event) => event.platform === "ios" && onboardedIds.has(event.participant));
  const iosPlayers = new Set(ios.map((event) => event.participant));
  const standaloneIos = new Set(ios.filter((event) => event.displayMode === "standalone").map((event) => event.participant));
  const gamePosts = new Map(posts.filter((event) => typeof event.matchId === "string").map((event) => [event.matchId, event]));
  const members = new Map<unknown, Set<string>>();
  const occupancy = new Map<unknown, { players: Set<string>; anonymousDepartures: number }>();
  const peakGuests = new Map<unknown, number>();
  const filled = new Set<unknown>();
  for (const event of events) {
    const game = gamePosts.get(event.matchId);
    if (!game || event.timestamp < game.timestamp) continue;
    const roster = occupancy.get(event.matchId) ?? { players: new Set<string>(), anonymousDepartures: 0 };
    occupancy.set(event.matchId, roster);
    if (event.eventName === "match_joined") {
      const players = members.get(event.matchId) ?? new Set<string>();
      players.add(event.participant);
      members.set(event.matchId, players);
      roster.players.add(event.participant);
      const guests = typeof event.joinedPlayers === "number"
        ? event.joinedPlayers
        : Math.max(0, roster.players.size - roster.anonymousDepartures);
      const capacity = typeof game.spotsTotal === "number" && game.spotsTotal > 0 ? game.spotsTotal : Infinity;
      peakGuests.set(event.matchId, Math.max(peakGuests.get(event.matchId) ?? 0, Math.min(capacity, guests)));
      if (guests >= capacity) filled.add(event.matchId);
    } else if (event.eventName === "game_left") {
      roster.players.delete(event.participant);
    } else if (event.eventName === "player_removed" || event.eventName === "host_changed") {
      if (roster.players.size > roster.anonymousDepartures) roster.anonymousDepartures++;
    }
  }
  const openedIds = new Set(opens.map((event) => event.alertId).filter((id) => typeof id === "string"));
  const alertGroups = [
    ["New games", ["new_game"]],
    ["Changes to my games", ["player_joined", "player_left", "player_removed", "host_transferred", "game_deleted"]],
    ["Game reminders", ["game_reminder"]],
    ["Chat messages", ["new_message"]],
  ] as const;
  const chats = new Set(messages.map((event) => event.matchId).filter((id) => gamePosts.has(id)));
  const pendingPrompts = new Set<string>();
  const replies = { still_here_yes: 0, still_here_changed: 0, still_here_skipped: 0 };
  for (const event of events) {
    if (typeof event.courtId !== "string") continue;
    const key = JSON.stringify([event.participant, event.courtId]);
    if (event.eventName === "still_here_shown") pendingPrompts.add(key);
    else if (event.eventName === "still_here_yes" || event.eventName === "still_here_changed" || event.eventName === "still_here_skipped") {
      if (pendingPrompts.delete(key)) replies[event.eventName]++;
    }
  }
  const stats = {
    players: participants.length,
    newThisWeek: newPlayers.filter((person) => person.signedUpAt! > end - 7 * DAY).length,
    signups: newPlayers.length,
    finishedSignups: newPlayers.filter((person) => person.onboardingDone).length,
    weeklyActive: new Set(appOpens.filter((event) => event.timestamp > end - 7 * DAY).map((event) => event.participant)).size,
    onboarded: onboarded.length,
    locationAllowed: onboarded.filter((person) => person.locationEnabled).length,
    autoEnabled: onboarded.filter((person) => person.autoCheckin).length,
    notificationsEnabled: onboarded.filter((person) => person.notificationsEnabled).length,
    iosPlayers: iosPlayers.size,
    standaloneIos: standaloneIos.size,
    checkins: checkins.length,
    posted: posts.length,
    joined: members.size,
    filled: filled.size,
    cancelled: new Set(named("game_deleted").filter((event) => gamePosts.has(event.matchId)).map((event) => event.matchId)).size,
    handoffs: named("host_changed").length,
    removed: named("player_removed").length,
    averagePlayers: mean([...gamePosts.keys()].map((id) => 1 + (peakGuests.get(id) ?? 0))),
    messagesPerGame: gamePosts.size ? messages.filter((event) => gamePosts.has(event.matchId)).length / gamePosts.size : null,
    gamesWithChat: chats.size,
    returning: [...active.values()].filter((dates) => dates.size >= 2).length,
    dailyActive: [...active.values()].reduce((total, dates) => total + dates.size, 0) / windowDays,
    checkinPlayers: checkinsByPlayer.size,
    repeatCheckins: [...checkinsByPlayer].filter(([id, dates]) => {
      const first = firstCheckin.get(id);
      return first !== undefined && dates.some((date) => date > first && date - first <= 7 * DAY);
    }).length,
    shown: named("still_here_shown").length,
    yes: replies.still_here_yes,
    changed: replies.still_here_changed,
    dismissed: replies.still_here_skipped,
    wrongCourt: named("confirm_no").length,
    openedFromInbox: new Set(opens.filter((event) => event.source === "inbox" && typeof event.alertId === "string").map((event) => event.alertId)).size
      + opens.filter((event) => event.source === "inbox" && typeof event.alertId !== "string").length,
    windowDays,
  };
  const alerts = alertGroups.map(([label, types]) => {
    const group = sends.filter((event) => (types as readonly unknown[]).includes(event.alertType));
    const opened = group.filter((event) => openedIds.has(event.alertId as string)).length;
    return { label, sent: group.length, opened, rate: percent(opened, group.length) };
  });
  return { events, hypothesisEvents, participants, stats, daily: [...daily.values()], alerts };
}
