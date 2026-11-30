import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { LiveCourtMap } from "../components/LiveCourtMap";
import { useLiveActivity } from "../hooks/useLiveActivity";
import { dashboardError } from "../utils/dashboardError";
import { liveActivity, liveGameLabel, liveRange } from "../utils/liveActivity";
import styles from "./LiveActivityPage.module.css";

const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const formatTime = (value: number) => Number.isFinite(value) ? time.format(value) : "—";

export function LiveActivityPage() {
  const { data, failed, retry } = useLiveActivity();
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const snapshot = useMemo(() => data ? liveActivity(data, now) : null, [data, now]);
  const select = useCallback((id: string) => setSelected((previous) => previous === id ? null : id), []);
  const courtNames = useMemo(() => new Map(data?.courts.map((court) => [court.id, court.name])), [data?.courts]);
  const courtName = (id: string) => courtNames.get(id) ?? "Unknown court";
  const errors = data?.errors.filter((row) => Number.isFinite(row.timestamp) && row.timestamp <= now
    && day.format(row.timestamp) === day.format(now) && (!row.uid || !data.team.includes(row.uid))).length ?? 0;

  return (
    <main className={styles.main}>
      <h2>Live activity</h2>
      <p className={styles.subtitle}>Right now across Atlanta · updates live</p>
      {failed ? (
        <section role="alert">
          <p>{dashboardError("load live activity")}</p>
          <button onClick={retry}>Try again</button>
        </section>
      ) : !data || !snapshot ? <p role="status">Loading live activity…</p> : (
        <>
          <Link className={styles.attention} to="/errors"><strong>Needs attention:</strong> {errors ? `${errors} client ${errors === 1 ? "error" : "errors"} today` : "View Errors & health"} ›</Link>
          <div className={styles.metrics}>
            {[
              ["Players checked in", snapshot.checkins.length, `${snapshot.auto} auto · ${snapshot.manual} manual`],
              ["Courts with players", snapshot.reports.length, `of ${data.courts.length}`],
              ["Open games", snapshot.games.length, `${snapshot.soon} start within 1 hour`],
              ["Active chats", snapshot.activeChats, `${snapshot.messagesToday} messages today`],
              ["Alerts sent today", snapshot.alertsSent, snapshot.alertsSent
                ? `${snapshot.alertsOpened} opened (${Math.round(snapshot.alertsOpenedOfTodaySends / snapshot.alertsSent * 100)}%)`
                : `${snapshot.alertsOpened} opened`],
            ].map(([label, value, detail]) => (
              <section className={styles.card} key={label}>
                <h3>{label}</h3><strong>{value}</strong><p>{detail}</p>
              </section>
            ))}
          </div>
          <div className={styles.content}>
            <section className={styles.panel}>
              <h3>Court map</h3>
              {selected && <button onClick={() => setSelected(null)}>Clear filter · {courtName(selected)}</button>}
              <LiveCourtMap courts={data.courts} reports={snapshot.reports} selected={selected} select={select} />
            </section>
            <div className={styles.tables}>
              <section className={styles.panel}>
                <h3 id="live-checkins">Checked in now</h3>
                <table aria-labelledby="live-checkins">
                  <thead><tr><th>Court</th><th>Player</th><th>How</th><th>Range</th><th>Since</th></tr></thead>
                  <tbody>
                    {snapshot.checkins.filter((row) => !selected || row.courtId === selected).map((row) => (
                      <tr key={row.id}><td>{courtName(row.courtId)}</td><td>{data.users[row.uid] || "Unknown player"}</td><td>{row.method === "auto" ? "Auto" : "Manual"}</td><td>{row.playerCount ? liveRange(row.playerCount) : "—"}</td><td>{formatTime(row.checkedInAt)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className={styles.panel}>
                <h3 id="live-games">Open games</h3>
                <table aria-labelledby="live-games">
                  <thead><tr><th>Game</th><th>Court</th><th>Starts</th><th>Spots</th><th>Chat</th></tr></thead>
                  <tbody>
                    {snapshot.games.filter((row) => !selected || row.courtId === selected).map((row) => (
                      <tr key={row.id}><td>{liveGameLabel(row)}</td><td>{courtName(row.courtId)}</td><td>{formatTime(row.startAt)}</td><td>{typeof row.spotsTotal === "number" ? `${1 + (row.playerUids?.length ?? 0)}/${1 + row.spotsTotal}` : "—"}</td><td>{row.messages} msgs</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
