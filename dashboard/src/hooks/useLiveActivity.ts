import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, query, Timestamp, where, type DocumentData, type Query } from "firebase/firestore";
import type { Court } from "../../../src/types/types";
import { db } from "../firebase";
import type { LiveData } from "../utils/liveActivity";
import { logDashboardFailure } from "../utils/logDashboardFailure";

interface LiveSources extends LiveData {
  courts: Court[];
  users: Record<string, string>;
  errors: { uid?: string; timestamp: number }[];
}

type Source = keyof LiveSources;
const sources: Source[] = ["team", "courts", "users", "checkins", "reports", "matches", "events", "errors"];

function millis(value: unknown) {
  return value instanceof Timestamp ? value.toMillis() : NaN;
}

export function useLiveActivity() {
  const [data, setData] = useState<Partial<LiveSources>>({});
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const onError = (error: unknown) => {
      if (!active) return;
      setFailed(true);
      void logDashboardFailure("listener_failed", "live-activity", error);
    };
    function update<K extends Source>(key: K, value: LiveSources[K]) {
      if (active) setData((previous) => ({ ...previous, [key]: value }));
    }
    function listen<K extends Exclude<Source, "team">>(key: K, ref: Query, parse: (rows: DocumentData[]) => LiveSources[K]) {
      return onSnapshot(ref, (snapshot) => {
        update(key, parse(snapshot.docs.map((row) => ({ ...row.data(), id: row.id }))));
      }, onError);
    }
    const all = (name: string) => collection(db, name);
    const subscriptions = [
      onSnapshot(doc(db, "config/teamAccounts"), (snapshot) => {
        const uids: unknown = snapshot.data()?.uids;
        update("team", Array.isArray(uids) ? uids.filter((uid) => typeof uid === "string") : []);
      }, onError),
      listen("courts", all("courts"), (rows) => rows as Court[]),
      listen("users", all("users"), (rows) => Object.fromEntries(rows.map((row) => [
        row.id,
        [row.firstName, typeof row.lastName === "string" && row.lastName ? `${row.lastName[0]}.` : ""]
          .filter((field) => typeof field === "string" && field).join(" "),
      ]))),
      listen("checkins", query(all("checkins"), where("active", "==", true)), (rows) => rows.map((row) => ({
        ...row, checkedInAt: millis(row.checkedInAt), expiresAt: millis(row.expiresAt),
      })) as LiveSources["checkins"]),
      listen("reports", all("courtStatus"), (rows) => rows.map((row) => ({
        ...row, reportedAt: millis(row.reportedAt),
      })) as LiveSources["reports"]),
      listen("matches", query(all("matches"), where("startAt", ">", Timestamp.fromMillis(Date.now() - 3_600_000))), (rows) => rows.map((row) => ({
        ...row, startAt: millis(row.startAt),
      })) as LiveSources["matches"]),
      listen("events", query(all("events"), where("eventName", "in", ["chat_message_sent", "alert_created", "notification_opened"])), (rows) => rows.map((row) => ({
        ...row, timestamp: millis(row.timestamp),
      })) as LiveSources["events"]),
      listen("errors", query(all("clientErrors"), where("createdAt", ">=", Timestamp.fromMillis(Date.now() - 172_800_000))), (rows) => rows.map((row) => ({
        uid: row.uid, timestamp: millis(row.createdAt),
      }))),
    ];
    return () => {
      active = false;
      for (const unsubscribe of subscriptions) unsubscribe();
    };
  }, [attempt]);

  function retry() {
    setFailed(false);
    setData({});
    setAttempt((value) => value + 1);
  }

  return { data: sources.every((key) => data[key] !== undefined) ? data as LiveSources : null, failed, retry };
}
