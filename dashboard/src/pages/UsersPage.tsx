import { CourtDetailsEditor } from "./CourtDetailsEditor";
import { useEffect, useMemo, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  buildUsersDirectory,
  filterUsersDirectory,
  type DirectoryAuthInput,
  type DirectoryEventInput,
  type DirectoryProfileInput,
  type UsersRoleFilter,
} from "../../../src/utils/usersDirectory";
import { auth, db, functions } from "../firebase";
import { dashboardError } from "../utils/dashboardError";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import usageStyles from "./UsagePage.module.css";
import styles from "./UsersPage.module.css";

const DAY = 86_400_000;
const atlantaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

function toMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatLastActive(timestamp: number | null, now: number) {
  if (timestamp === null || !Number.isFinite(timestamp)) return "—";
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round((Date.parse(atlantaDay.format(now)) - Date.parse(atlantaDay.format(timestamp))) / DAY);
  if (days <= 1) return "Yesterday";
  return `${days} days ago`;
}

async function loadUsersDirectoryData() {
  const directoryCall = httpsCallable<void, DirectoryAuthInput[]>(functions, "usersDirectory");
  const [directoryResult, userDocs, eventDocs, teamDoc] = await Promise.all([
    directoryCall(),
    getDocsFromServer(collection(db, "users")),
    getDocsFromServer(collection(db, "events")),
    getDocFromServer(doc(db, "config/teamAccounts")),
  ]);

  const profiles: DirectoryProfileInput[] = userDocs.docs.map((snap) => ({
    uid: snap.id,
    ...snap.data(),
  }));

  const events: DirectoryEventInput[] = eventDocs.docs.flatMap((snap) => {
    const data = snap.data();
    const timestamp = toMillis(data.timestamp);
    if (typeof data.uid !== "string" || timestamp === null) return [];
    return [{ uid: data.uid, timestamp }];
  });

  const rawTeam: unknown = teamDoc.data()?.uids;
  const teamUids = Array.isArray(rawTeam) ? rawTeam.filter((uid): uid is string => typeof uid === "string") : [];

  return {
    now: Date.now(),
    profiles,
    authUsers: directoryResult.data,
    events,
    teamUids,
  };
}

export function UsersPage() {
  const [tab, setTab] = useState<"users" | "courts">("users");
  const [filter, setFilter] = useState<UsersRoleFilter>("all");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Awaited<ReturnType<typeof loadUsersDirectoryData>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void loadUsersDirectoryData().then((value) => {
      if (!active) return;
      setData(value);
      setFailed(false);
    }).catch((error: unknown) => {
      if (!active) return;
      setFailed(true);
      void logDashboardFailure("listener_failed", "data-users", error);
    });
    return () => { active = false; };
  }, [attempt]);

  const currentUid = auth.currentUser?.uid ?? null;

  const rows = useMemo(
    () => data ? buildUsersDirectory(data) : [],
    [data],
  );

  const { items, counts } = useMemo(
    () => filterUsersDirectory(rows, filter, query),
    [rows, filter, query],
  );

  async function toggleTeamAccount(uid: string, makeTeam: boolean) {
    if (!makeTeam && uid === currentUid) return;
    setSavingUid(uid);
    setSaveFailed(false);
    try {
      const nextUids = await runTransaction(db, async (transaction) => {
        const ref = doc(db, "config/teamAccounts");
        const snapshot = await transaction.get(ref);
        const raw: unknown = snapshot.data()?.uids;
        const current = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
        const updated = makeTeam
          ? Array.from(new Set([...current, uid]))
          : current.filter((item) => item !== uid || item === currentUid);
        transaction.update(ref, { uids: updated });
        return updated;
      });
      setData((previous) => previous ? { ...previous, teamUids: nextUids } : previous);
    } catch (error: unknown) {
      setSaveFailed(true);
      void logDashboardFailure("save_failed", "team-accounts", error);
    } finally {
      setSavingUid(null);
    }
  }

  return (
    <main className={usageStyles.main}>
      <header className={usageStyles.header}>
        <div>
          <h2>Data &amp; users</h2>
          <p>{tab === "courts" ? "Edit the details players see for each court." : "Players and team accounts."} Changes apply immediately.</p>
        </div>
        <div className={usageStyles.controls}>
          <div role="group" aria-label="Section">
            <button type="button" aria-pressed={tab === "users"} onClick={() => setTab("users")}>Users</button>
            <button type="button" aria-pressed={tab === "courts"} onClick={() => setTab("courts")}>Court details</button>
          </div>
        </div>
      </header>
      {tab === "courts" ? (
        <CourtDetailsEditor editorNames={Object.fromEntries(rows.map((row) => [row.uid, row.name]))} />
      ) : failed ? (
        <section className={styles.alert} role="alert">
          <p>{dashboardError("load data and users")}</p>
          <button type="button" onClick={() => { setFailed(false); setAttempt((count) => count + 1); }}>Try again</button>
        </section>
      ) : !data ? (
        <p role="status">Loading data and users…</p>
      ) : (
        <>
          {saveFailed && (
            <section className={styles.alert} role="alert">
              <p>{dashboardError("update team accounts")}</p>
            </section>
          )}
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name or email"
              aria-label="Search name or email"
            />
            <div className={styles.filters} role="group" aria-label="Account filter">
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All {counts.all}</button>
              <button type="button" aria-pressed={filter === "players"} onClick={() => setFilter("players")}>Players {counts.players}</button>
              <button type="button" aria-pressed={filter === "team"} onClick={() => setFilter("team")}>Team {counts.team}</button>
            </div>
          </div>
          <section className={usageStyles.card}>
            <table aria-label="Users">
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col">Email</th>
                  <th scope="col">Onboarding</th>
                  <th scope="col">A/B group</th>
                  <th scope="col">Sports and skill</th>
                  <th scope="col">Last active</th>
                  <th scope="col">Team account</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={styles.empty}>No matching accounts.</td>
                  </tr>
                ) : items.map((row) => (
                  <tr key={row.uid}>
                    <td>{row.name}</td>
                    <td>{row.email}</td>
                    <td>
                      <span className={`${styles.badge} ${row.onboardingComplete ? styles.done : styles.step}`}>
                        {row.onboardingStatus}
                      </span>
                    </td>
                    <td>{row.abGroup}</td>
                    <td>{row.sportsAndSkill}</td>
                    <td>{formatLastActive(row.lastActiveAt, data.now)}</td>
                    <td>
                      <button
                        type="button"
                        role="switch"
                        className={styles.switch}
                        aria-checked={row.isTeam}
                        aria-label={`Team account for ${row.name}`}
                        disabled={row.uid === currentUid || savingUid === row.uid}
                        onClick={() => { void toggleTeamAccount(row.uid, !row.isTeam); }}
                      >
                        <span className={styles.thumb} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={styles.footer}>Showing {items.length} of {counts.all} · Team accounts are excluded from G3, G4 and G6 results.</p>
          </section>
        </>
      )}
    </main>
  );
}
