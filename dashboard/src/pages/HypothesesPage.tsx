import { useEffect, useMemo, useState, type ReactNode } from "react";
import { percent, round as roundNumber } from "../../../src/utils/exportStats";
import { hypothesisStats } from "../../../src/utils/hypothesisStats";
import { selectUsage, type TestingRound } from "../../../src/utils/usageStats";
import { downloadAnalytics, loadUsage } from "../utils/analyticsData";
import { dashboardError } from "../utils/dashboardError";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import styles from "./UsagePage.module.css";
import hypotheses from "./HypothesesPage.module.css";

function share(count: number, total: number) {
  const value = percent(count, total);
  return value === null ? "—" : `${Math.round(value)}%`;
}

function Table({ label, columns, rows }: { label: string; columns: string[]; rows: ReactNode[][] }) {
  return <table aria-label={label}>
    <thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
    <tbody>{rows.map(([name, ...cells]) => <tr key={String(name)}><th scope="row">{name}</th>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
  </table>;
}

function Results({ result }: { result: ReturnType<typeof hypothesisStats> }) {
  const { groups, noGroup, accuracy, games, push } = result;
  const compare = ["Metric", ...groups.map(({ variant }) => variant)];
  const compareAccuracy = ["Result", ...accuracy.map(({ variant }) => variant)];
  const gameRows: Array<[string, number]> = [
    ["Joined within 30 min", games.within30], ["Joined within 1 hour", games.within60],
    ["Joined before start time", games.beforeStart], ["Never joined", games.never],
  ];
  return <>
    <div className={`${styles.two} ${hypotheses.grid}`}>
      <section className={styles.card} aria-labelledby="hypotheses-q1">
        <h3 id="hypotheses-q1"><span className={hypotheses.tag}>Q1</span> Do more players check in automatically than manually?</h3>
        <p>Players who allowed location, by variant</p>
        <Table label="Check-ins by variant" columns={compare} rows={[
          ["Players", ...groups.map((group) => group.players)],
          ["Have auto check-in on", ...groups.map((group) => share(group.autoOn, group.players))],
          ["Check-ins per active player", ...groups.map((group) => roundNumber(group.perActive, 1) ?? "—")],
          ["Share of check-ins that were automatic", ...groups.map((group) => group.autoShare === null ? "—" : `${Math.round(group.autoShare)}%`)],
        ]} />
        <p>No group: {noGroup}</p>
      </section>
      <section className={styles.card} aria-labelledby="hypotheses-q2">
        <h3 id="hypotheses-q2"><span className={hypotheses.tag}>Q2</span> Does the live count match reality?</h3>
        <p>Team in-person counts vs. the app’s range at that moment ({accuracy[0].visits} visits)</p>
        <Table label="Live count accuracy" columns={compareAccuracy} rows={[
          ["Same range", ...accuracy.map((group) => share(group.same, group.compared))],
          ["Off by one range", ...accuracy.map((group) => share(group.offOne, group.compared))],
          ["Off by two or more", ...accuracy.map((group) => share(group.offMore, group.compared))],
          ["No recent reports", ...accuracy.map((group) => group.noReports)],
        ]} />
        <h4>Player trust in the live count</h4>
        <Table label="In-app trust prompt" columns={["In-app trust prompt (1–5)", ...compareAccuracy.slice(1)]} rows={[
          ["Average rating", ...accuracy.map((group) => roundNumber(group.rating, 1) ?? "—")],
          ["Ratings / skipped", ...accuracy.map((group) => `${group.ratings} / ${group.skipped}`)],
        ]} />
      </section>
      <section className={styles.card} aria-labelledby="hypotheses-q3">
        <h3 id="hypotheses-q3"><span className={hypotheses.tag}>Q3</span> Do games get joined, and how fast?</h3>
        <p>Time from posting to first join ({games.total} games)</p>
        {gameRows.map(([label, value]) => <div className={styles.funnel} key={label}>
          <span>{label}</span><strong>{share(value, games.total)}</strong>
          <progress aria-label={label} max={games.total || 1} value={value} />
        </div>)}
        <dl className={styles.rows}>
          <div><dt>Median time to first join</dt><dd>{games.medianMinutes === null ? "—" : `${roundNumber(games.medianMinutes, 1)} min`}</dd></div>
          <div><dt>Filled before start</dt><dd>{share(games.filled, games.total)}</dd></div>
        </dl>
      </section>
      <section className={styles.card} aria-labelledby="hypotheses-q4">
        <h3 id="hypotheses-q4"><span className={hypotheses.tag}>Q4</span> Do targeted notifications get players to join?</h3>
        <p>Push on means notifications were allowed on Android or the iPhone Home Screen app.</p>
        <Table label="Join sources" columns={["Players", "Joins", "From alerts", "Push", "Banner", "Inbox"]} rows={push.map((group) => [
          group.label, group.joins, share(group.push + group.banner + group.inbox, group.joins),
          share(group.push, group.joins), share(group.banner, group.joins), share(group.inbox, group.joins),
        ])} />
        <h4>New-game alerts → joins</h4>
        <Table label="New-game alert funnel" columns={["Players", "Alerts sent", "Opened", "Joined that game"]} rows={push.map((group) => [
          group.label, group.sent, `${group.opened} (${share(group.opened, group.sent)})`, `${group.joined} (${share(group.joined, group.sent)})`,
        ])} />
      </section>
    </div>
    <section className={styles.card} aria-labelledby="hypotheses-switches">
      <h3 id="hypotheses-switches">A/B setting switches</h3>
      <p>Setting changes count players who allowed location and changed the setting themselves.</p>
      <Table label="A/B setting switches" columns={["Group (default)", "All players", "Allowed location", "Changed during onboarding", "Changed later in Settings", "Auto check-in on now"]}
        rows={groups.map((group) => {
          const direction = group.variant === "auto_on" ? "on → off" : "off → on";
          return [group.variant, group.total, group.players, `${group.onboarding} (${direction})`, `${group.settings} (${direction})`, `${group.autoOn} of ${group.players}`];
        })} />
    </section>
    <p className={hypotheses.note}>Small sample. Treat results as directional.</p>
  </>;
}

export function HypothesesPage() {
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
      void logDashboardFailure("listener_failed", "hypotheses", error);
    });
    return () => { active = false; };
  }, [attempt]);
  const usage = useMemo(() => data ? selectUsage(data.people, data.rows, data.team, round, days, data.now) : null, [data, round, days]);
  const result = useMemo(() => usage ? hypothesisStats(usage.participants, usage.hypothesisEvents) : null, [usage]);

  return <main className={styles.main}>
    <header className={styles.header}>
      <div><h2>Hypotheses (Q1–Q4)</h2><p>A/B test: check-in default (auto_on vs auto_off)</p></div>
      <div className={styles.controls}>
        <div role="group" aria-label="Testing round">
          {([["sprint4", "Sprint 4"], ["sprint5", "Sprint 5"], ["all", "All"]] as const).map(([key, label]) =>
            <button key={key} aria-pressed={round === key} onClick={() => setRound(key)}>{label}</button>)}
        </div>
        <div role="group" aria-label="Date range">
          {[7, 14, 30].map((value) => <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{value} days</button>)}
        </div>
        <button className={styles.export} disabled={!usage} onClick={() => { if (usage && data) downloadAnalytics(usage, data); }}>Export CSV</button>
      </div>
    </header>
    {round !== "sprint5" && <p className={hypotheses.note}>Sprint 4 results were affected by the F1 and F2 bugs.</p>}
    {failed ? <section role="alert"><p>{dashboardError("load hypotheses")}</p><button onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button></section>
      : result ? <Results result={result} /> : <p role="status">Loading hypotheses…</p>}
  </main>;
}
