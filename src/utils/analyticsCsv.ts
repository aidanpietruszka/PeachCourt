import { hypothesisStats, hypothesisSummary } from "./hypothesisStats.ts";
import { checkInMethod, participantRows, summarize, type ExportEvent, type Participant, type ParticipantRow, type StatRow } from "./exportStats.ts";
import type { selectUsage } from "./usageStats.ts";

type Columns<T> = Array<[string, (row: T, courts: Record<string, string>) => unknown]>;

const EVENT_COLUMNS: Columns<ExportEvent> = [
  ["participant", (event) => event.participant],
  ["time", (event) => formatTime(event.timestamp)],
  ["event", (event) => event.eventName],
  ["court", (event, courts) => typeof event.courtId === "string" ? courts[event.courtId] ?? "Unknown" : null],
  ["reported_count", (event) => event.reportedCount],
  ["player_count", (event) => event.playerCount],
  ["duration_minutes", (event) => event.durationMinutes],
  ["scheduled_arrival", (event) => formatTime(event.scheduledArrivalAt)],
  [
    "time_to_check_in_s",
    (event) =>
      typeof event.timeToCheckIn === "number"
        ? Math.round(event.timeToCheckIn / 100) / 10
        : null,
  ],
  [
    "distance_m",
    (event) =>
      typeof event.distance === "number" ? Math.round(event.distance) : null,
  ],
  ["answer", (event) => event.answer],
  ["rating", (event) => event.rating],
  ["live_count", (event) => event.liveCount],
  ["game", (event) => event.matchId],
  ["sport", (event) => event.sport],
  ["format", (event) => event.format],
  ["skill_level", (event) => event.skillLevel],
  ["spots_total", (event) => event.spotsTotal],
  ["minutes_to_join", (event) => event.minutesToJoin],
  ["join_source", (event) => event.joinSource],
  ["home_screen", (event) => event.homeScreen],
  ["alert_type", (event) => event.alertType],
  ["granted", (event) => event.granted],
  ["game_start", (event) => formatTime(event.startAt)],
  ["check_in_method", (event) => checkInMethod(event)],
  ["app_count", (event) => event.appPlayerCount],
  ["auto_was_on", (event) => event.wasOn],
  ["auto_is_on", (event) => event.isOn],
  ["change_screen", (event) => event.source],
  ["change_cause", (event) => event.cause],
  ["variant", (event) => event.variant],
  ["platform", (event) => event.platform],
  ["display_mode", (event) => event.displayMode],
];

const PARTICIPANT_COLUMNS: Columns<ParticipantRow> = [
  ["participant", (row) => row.participant],
  ["signed_up", (row) => formatTime(row.signedUpAt)],
  ["method", (row) => row.method],
  ["court_views", (row) => row.courtViews],
  ["check_ins", (row) => row.checkIns],
  ["check_outs", (row) => row.checkOuts],
  ["trust_ratings", (row) => row.trustRatings],
  ["games_posted", (row) => row.gamesPosted],
  ["games_joined", (row) => row.gamesJoined],
  ["variant", (row) => row.variant],
  ["location_on", (row) => row.locationOn],
  ["auto_checkin_now", (row) => row.autoCheckinNow],
  ["auto_on_to_off", (row) => row.autoOnToOff],
  ["auto_off_to_on", (row) => row.autoOffToOn],
  ["auto_off_by_location", (row) => row.autoOffByLocation],
];

const SUMMARY_COLUMNS: Columns<StatRow> = [
  ["section", (row) => row.section],
  ["metric", (row) => row.metric],
  ["value", (row) => row.value],
  ["n", (row) => row.n],
];

const atlantaTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York", dateStyle: "short", timeStyle: "medium",
});

function formatTime(milliseconds: unknown) {
  if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds)) {
    return null;
  }
  return atlantaTime.format(milliseconds);
}

function csvCell(value: unknown) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv<T>(columns: Columns<T>, rows: T[], courts: Record<string, string>) {
  const lines = [columns.map(([name]) => name).join(",")];
  rows.forEach((row) =>
    lines.push(columns.map(([, read]) => csvCell(read(row, courts))).join(",")),
  );
  return `${lines.join("\n")}\n`;
}

export function analyticsCsv(
  participants: Participant[],
  events: ExportEvent[],
  courts: Record<string, string>,
  usage?: ReturnType<typeof selectUsage>,
  missingHours?: number,
) {
  const countVisits = usage?.hypothesisEvents.filter((event) => event.eventName === "in_person_count") ?? [];
  const summary = summarize(participants, [...events, ...countVisits], courts);
  summary.push(...hypothesisSummary(hypothesisStats(participants, usage?.hypothesisEvents ?? events)));
  if (usage) {
    for (const [metric, value] of Object.entries(usage.stats)) {
      summary.push({ section: "Usage & engagement", metric, value, n: participants.length });
    }
    if (missingHours !== undefined) summary.push({ section: "Usage & engagement", metric: "Courts missing hours", value: missingHours, n: Object.keys(courts).length });
    for (const { label, sent, opened, rate } of usage.alerts) {
      summary.push(
        { section: "Alert types", metric: `${label} sent`, value: sent, n: sent },
        { section: "Alert types", metric: `${label} opened`, value: opened, n: sent },
        { section: "Alert types", metric: `${label} open rate (%)`, value: rate, n: sent },
      );
    }
    for (const row of usage.daily) {
      summary.push(
        { section: "Daily check-ins", metric: `${row.day} auto`, value: row.auto, n: row.auto + row.manual },
        { section: "Daily check-ins", metric: `${row.day} manual`, value: row.manual, n: row.auto + row.manual },
      );
    }
  }
  return {
    "events.csv": toCsv(EVENT_COLUMNS, events, courts),
    "participants.csv": toCsv(PARTICIPANT_COLUMNS, participantRows(participants, events), courts),
    "summary.csv": toCsv(SUMMARY_COLUMNS, summary, courts),
  };
}
