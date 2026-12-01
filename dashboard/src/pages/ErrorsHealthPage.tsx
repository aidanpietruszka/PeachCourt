import { useEffect, useState, type ReactNode } from "react";
import { collection, getDocsFromServer, query, Timestamp, where, type DocumentData } from "firebase/firestore";
import { buildErrorsHealth, type ErrorRangeDays, type SystemHealthRecord } from "../../../src/utils/errorsHealth";
import { db } from "../firebase";
import { loadUsage } from "../utils/analyticsData";
import { dashboardError } from "../utils/dashboardError";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import styles from "./UsagePage.module.css";
import health from "./ErrorsHealthPage.module.css";

const ranges = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]] as const;
const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" });
const consoleProject = "https://console.firebase.google.com/project/peachcourt-c1b2c";
const string = (value: unknown) => typeof value === "string" ? value : "";
const millis = (value: unknown) => value instanceof Timestamp ? value.toMillis() : typeof value === "number" ? value : NaN;
const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function since(value: number | null, now: number) {
  if (value === null) return "—";
  const minutes = Math.max(0, Math.floor((now - value) / 60_000));
  if (!minutes) return "Just now";
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), "hour");
  return relativeTime.format(-Math.floor(minutes / 1440), "day");
}

async function readCollection(name: string, since?: number) {
  const records = collection(db, name);
  const scope = since === undefined ? records : query(records, where("createdAt", ">=", Timestamp.fromMillis(since)));
  return (await getDocsFromServer(scope)).docs;
}

function clientError(data: DocumentData) {
  return {
    type: string(data.type), screen: string(data.screen), device: string(data.device),
    browser: string(data.browser), appVersion: string(data.appVersion), code: string(data.code),
    message: string(data.message), uid: string(data.uid) || null, createdAt: millis(data.createdAt),
  };
}

async function loadHealth() {
  const now = Date.now();
  const day = 86_400_000;
  const [usage, client, errors, jobs] = await Promise.all([
    loadUsage(), readCollection("clientErrors", now - 61 * day), readCollection("systemErrors", now - day), readCollection("systemHealth"),
  ]);
  const systemHealth: Record<string, SystemHealthRecord> = Object.fromEntries(jobs.map((job) => {
    const data = job.data();
    return [job.id, { lastRunAt: millis(data.lastRunAt), status: string(data.status), error: string(data.error) || null }];
  }));
  return {
    people: usage.people, events: usage.rows, teamUids: usage.team, now,
    clientErrors: client.map((row) => clientError(row.data())),
    systemErrors: errors.map((row) => {
      const data = row.data();
      return {
        functionName: string(data.functionName), kind: string(data.kind), code: string(data.code),
        tokenRemoved: data.tokenRemoved === true, createdAt: millis(data.createdAt),
      };
    }),
    systemHealth,
  };
}

function Table({ name, headings, rows }: { name: string; headings: string[]; rows: ReactNode[][] }) {
  return <table aria-label={name}>
    <thead><tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody>
  </table>;
}

function HealthResults({ data, label, now }: { data: ReturnType<typeof buildErrorsHealth>; label: string; now: number }) {
  const { summary, daily, byType, byScreenDevice, latest, health: system } = data;
  const maximum = Math.max(1, ...daily.map(({ count }) => count));
  const delta = summary.delta > 0 ? `+${summary.delta}` : summary.delta;
  const totals = [
    ["Function errors", system.functionErrors],
    ["Push alerts failed", system.pushFailed, `${system.tokensRemoved} expired tokens removed`],
    ["Games blocked for overlap", system.overlapBlocked],
    ["Auto check-ins undone ('Wrong court')", system.wrongCourtUndone],
  ] as const;
  return <>
    <div className={health.cards}>
      {[
        [`Errors (${label})`, summary.total, `${delta} vs previous ${label}`],
        ["Players affected", summary.playersAffected, `of ${summary.weeklyActive} weekly active players`],
        ["Most common", summary.mostCommonLabel, summary.mostCommonScreen && `${summary.mostCommonCount} ${summary.mostCommonCount === 1 ? "error" : "errors"} · mostly ${summary.mostCommonScreen}`],
        ["Last error", since(summary.lastError?.timestamp ?? null, now), summary.lastError?.deviceLabel],
      ].map(([name, value, detail]) => <section key={name} className={styles.card}>
        <h3>{name}</h3><strong>{value}</strong>{detail && <p>{detail}</p>}
      </section>)}
    </div>
    {summary.total === 0 ? <section className={styles.card}><p>No client errors in the last {label}.</p></section> : <>
      <div className={styles.two}>
        <section className={styles.card}>
          <h3>Errors per day</h3>
          <ul className={health.chart}>{daily.map(({ day, count }) => <li key={day} title={`${day}: ${count}`}>
            <span>{count}</span><span className={health.bar} style={{ height: `${count / maximum * 100}px` }} /><small>{day.slice(5)}</small>
          </li>)}</ul>
        </section>
        <section className={styles.card}>
          <h3>By type</h3>
          <Table name="By type" headings={["Type", "Errors", "Players", "Last seen"]}
            rows={byType.map((row) => [row.label, row.count, row.players, since(row.lastSeen, now)])} />
        </section>
      </div>
      <div className={styles.two}>
        <section className={styles.card}>
          <h3>By screen and device</h3>
          <Table name="By screen and device" headings={["Screen", "iPhone Home Screen", "iPhone Safari", "Android", "Total"]}
            rows={byScreenDevice.map((row) => [row.screen, row.iphoneHomeScreen, row.iphoneSafari, row.android, row.total])} />
        </section>
        <section className={styles.card}>
          <h3>What gets logged</h3>
          <ul className={health.logged}>
            <li>Type, screen, device, browser, app version, error code, message, and time.</li>
            <li>Players use the same anonymous IDs as the CSV export.</li>
            <li>Location, chat text, and settings values are excluded.</li>
            <li>Listener errors are recorded once per session and removed if the player deletes their account.</li>
          </ul>
        </section>
      </div>
      <section className={styles.card}>
        <h3>Latest errors</h3>
        <Table name="Latest errors" headings={["Time", "Type", "Screen", "Device", "Code and message", "Player"]}
          rows={latest.map((row) => [time.format(row.timestamp), row.typeLabel, row.screenLabel, row.deviceLabel, row.codeAndMessage, row.player])} />
      </section>
    </>}
    <div className={styles.two}>
      <section className={styles.card}>
        <h3>Last 24 hours</h3>
        <dl className={styles.rows}>{totals.map(([name, value, detail]) => <div key={name}>
          <dt>{name}</dt><dd>{detail && <small>{detail} </small>}{value}</dd>
        </div>)}</dl>
      </section>
      <div className={health.stack}>
        <section className={styles.card}>
          <h3>Scheduled jobs</h3>
          <Table name="Scheduled jobs" headings={["Job", "Runs", "Last run", "Status"]}
            rows={system.jobs.map((job) => [job.label, job.runs, since(job.lastRunAt, now),
              job.status === "ok" ? "OK" : job.status === "error" ? <span title={job.error ?? undefined}>Error</span> : "No runs yet"])} />
        </section>
        <section className={styles.card}>
          <h3>Cost &amp; limits</h3>
          <dl className={styles.rows}>
            <div><dt>Blaze spend this month</dt><dd>$5 cutoff set · <a href={`${consoleProject}/usage`} target="_blank" rel="noreferrer" aria-label="Open Firebase billing console">Open console ›</a></dd></div>
            <div><dt>Database reads / writes today</dt><dd>Free quota: 50k reads / 20k writes per day · <a href={`${consoleProject}/firestore/usage`} target="_blank" rel="noreferrer" aria-label="Open Firebase Firestore usage console">Open console ›</a></dd></div>
          </dl>
        </section>
      </div>
    </div>
  </>;
}

export function ErrorsHealthPage() {
  const [days, setDays] = useState<ErrorRangeDays>(7);
  const [input, setInput] = useState<Awaited<ReturnType<typeof loadHealth>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    const refresh = () => {
      if (pending || document.hidden) return;
      pending = true;
      void loadHealth().then((data) => {
        if (!active) return;
        setInput(data);
        setFailed(false);
      }).catch((error: unknown) => {
        if (!active) return;
        setFailed(true);
        void logDashboardFailure("listener_failed", "errors-health", error);
      }).finally(() => { pending = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt]);

  const label = ranges.find(([value]) => value === days)![1];
  return <main className={styles.main}>
    <header className={styles.header}>
      <div><h2>Errors &amp; health</h2><p>Player errors and backend health</p></div>
      <div className={styles.controls}><div role="group" aria-label="Error range">
        {ranges.map(([value, name]) => <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{name}</button>)}
      </div></div>
    </header>
    {failed ? <section role="alert"><p>{dashboardError("load errors and health")}</p>
      <button onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Try again</button></section>
      : input ? <HealthResults data={buildErrorsHealth({ ...input, days })} label={label} now={input.now} /> : <p role="status">Loading errors and health…</p>}
  </main>;
}
