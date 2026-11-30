import { downloadAnalytics, loadUsage } from "../utils/analyticsData";
import { useEffect, useMemo, useState } from "react";
import { percent, round as roundNumber } from "../../../src/utils/exportStats";
import { selectUsage, type TestingRound } from "../../../src/utils/usageStats";
import { dashboardError } from "../utils/dashboardError";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import styles from "./UsagePage.module.css";

function percentage(part: number, whole: number) {
  const value = percent(part, whole);
  return value === null ? "—" : `${Math.round(value)}%`;
}

function average(value: number | null) {
  return roundNumber(value, 1) ?? "—";
}

function Rows({ rows }: { rows: Array<[string, string | number]> }) {
  return <dl className={styles.rows}>{rows.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}

export function UsagePage() {
  const [round, setRound] = useState<TestingRound>("sprint5");
  const [days, setDays] = useState(14);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadUsage>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void loadUsage().then((value) => {
      if (active) setData(value);
    }).catch((error: unknown) => {
      if (!active) return;
      setFailed(true);
      void logDashboardFailure("listener_failed", "usage-engagement", error);
    });
    return () => { active = false; };
  }, [attempt]);

  const usage = useMemo(() => data ? selectUsage(data.people, data.rows, data.team, round, days, data.now) : null, [data, round, days]);
  const stats = usage?.stats;

  return <main className={styles.main}>
    <header className={styles.header}>
      <div><h2>Usage &amp; engagement</h2><p>Last {days} days</p></div>
      <div className={styles.controls}>
        <div role="group" aria-label="Testing round">
          {([["sprint4", "Sprint 4"], ["sprint5", "Sprint 5"], ["all", "All"]] as const).map(([key, label]) =>
            <button key={key} aria-pressed={round === key} onClick={() => setRound(key)}>{label}</button>)}
        </div>
        <div role="group" aria-label="Date range">
          {[7, 14, 30].map((value) => <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{value} days</button>)}
        </div>
        <button className={styles.export} onClick={() => { if (usage && data) downloadAnalytics(usage, data); }} disabled={!usage}>Export CSV</button>
      </div>
    </header>
    {failed ? <section role="alert"><p>{dashboardError("load usage and engagement")}</p><button onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button></section>
      : !usage || !stats || !data ? <p role="status">Loading usage and engagement…</p> : <>
        <div className={styles.metrics}>
          {[
            ["Players", stats.players, `+${stats.newThisWeek} this week`],
            ["Weekly active", stats.weeklyActive, `${percentage(stats.weeklyActive, stats.players)} of players`],
            ["Finished onboarding", stats.finishedSignups, `${percentage(stats.finishedSignups, stats.signups)} of sign-ups`],
            ["Check-ins", stats.checkins, `${average(stats.checkins / stats.windowDays)} per day`],
            ["Games posted", stats.posted, `${average(stats.posted / stats.windowDays)} per day`],
          ].map(([label, value, detail]) => <section className={styles.card} key={label}>
            <h3>{label}</h3><strong>{value}</strong><p>{detail}</p>
          </section>)}
        </div>
        <div className={styles.two}>
          <section className={styles.card}>
            <h3>Setup funnel</h3><p>Share of players who finished onboarding</p>
            {[
              ["Location allowed", stats.locationAllowed, stats.onboarded],
              ["Auto check-in on", stats.autoEnabled, stats.onboarded],
              ["Notifications on", stats.notificationsEnabled, stats.onboarded],
              ["iPhone players using the Home Screen app", stats.standaloneIos, stats.iosPlayers],
            ].map(([label, count, total]) => (
              <div className={styles.funnel} key={label}>
                <span>{label}</span><strong>{percentage(Number(count), Number(total))}</strong>
                <progress aria-label={String(label)} value={Number(count)} max={Number(total) || 1} />
              </div>
            ))}
          </section>
          <section className={styles.card}>
            <h3>Check-ins per day</h3><p>Auto vs manual</p>
            <div className={styles.chart} role="list" aria-label="Daily check-ins">
              {usage.daily.map(({ day, auto, manual }) => {
                const peak = Math.max(1, ...usage.daily.map((row) => row.auto + row.manual));
                const label = `${day}: ${auto} auto, ${manual} manual`;
                return <div key={day} role="listitem" aria-label={label} title={label}>
                  <span style={{ height: `${manual / peak * 100}%` }} /><span style={{ height: `${auto / peak * 100}%` }} />
                </div>;
              })}
            </div>
            <p className={styles.legend}><span>Auto</span><span>Manual</span></p>
          </section>
        </div>
        <div className={styles.three}>
          <section className={styles.card}><h3>Games</h3><Rows rows={[
            ["Posted", stats.posted], ["Joined by at least one player", `${stats.joined} (${percentage(stats.joined, stats.posted)})`],
            ["Filled", `${stats.filled} (${percentage(stats.filled, stats.posted)})`], ["Cancelled by host", `${stats.cancelled} (${percentage(stats.cancelled, stats.posted)})`], ["Host hand-offs", stats.handoffs],
            ["Players removed by a host", stats.removed], ["Avg players per game", average(stats.averagePlayers)],
          ]} /></section>
          <section className={styles.card}>
            <h3>Alerts</h3>
            <table aria-label="Alerts"><thead><tr><th>Type</th><th>Sent</th><th>Opened</th><th>Open rate</th></tr></thead>
              <tbody>{usage.alerts.map((row) => <tr key={row.label}>
                <td>{row.label}</td><td>{row.sent}</td><td>{row.opened}</td><td>{percentage(row.opened, row.sent)}</td>
              </tr>)}<tr><td>Opened from inbox</td><td>—</td><td>{stats.openedFromInbox}</td><td>—</td></tr></tbody>
            </table>
          </section>
          <section className={styles.card}><h3>Chats &amp; court data</h3><Rows rows={[
            ["Chat messages per game", average(stats.messagesPerGame)], ["Games with any chat", percentage(stats.gamesWithChat, stats.posted)],
            ["Courts still missing hours", `${data.missingHours} of ${Object.keys(data.courts).length}`],
          ]} /></section>
        </div>
        <section className={styles.card}>
          <h3>Do players come back?</h3>
          <Rows rows={[
            ["Returning players", `${stats.returning} of ${stats.players} · Active on 2+ days (${percentage(stats.returning, stats.players)})`], ["Daily active (avg)", `${average(stats.dailyActive)} players per day`],
            ["Came back after first check-in", `${stats.repeatCheckins} of ${stats.checkinPlayers} · Within 7 days`],
          ]} />
          <h4>‘Still here?’ prompts</h4>
          <table aria-label="Still here prompts"><thead><tr><th>Shown</th><th>Yes, still here</th><th>No, it changed</th><th>Dismissed</th><th>‘Wrong court’ after auto check-in</th></tr></thead>
            <tbody><tr><td>{stats.shown}</td><td>{stats.yes} ({percentage(stats.yes, stats.shown)})</td><td>{stats.changed} ({percentage(stats.changed, stats.shown)})</td><td>{stats.dismissed} ({percentage(stats.dismissed, stats.shown)})</td><td>{stats.wrongCourt}</td></tr></tbody>
          </table>
        </section>
      </>}
  </main>;
}
