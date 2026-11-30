import { collection, doc, getDocFromServer, getDocsFromServer, Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { analyticsCsv } from "../../../src/utils/analyticsCsv";
import type { selectUsage, UsageEvent, UsagePerson } from "../../../src/utils/usageStats";
import { db, functions } from "../firebase";

type Account = Pick<UsagePerson, "uid" | "signedUpAt" | "method">;

export async function loadUsage() {
  const accountsCall = httpsCallable<void, Account[]>(functions, "usageAccounts");
  const [accounts, profiles, events, courts, team] = await Promise.all([
    accountsCall(),
    getDocsFromServer(collection(db, "users")),
    getDocsFromServer(collection(db, "events")),
    getDocsFromServer(collection(db, "courts")),
    getDocFromServer(doc(db, "config/teamAccounts")),
  ]);
  const byUid = new Map(profiles.docs.map((profile) => [profile.id, profile.data()]));
  const people = accounts.data.map((account) => {
    const profile = byUid.get(account.uid);
    return {
      ...account,
      onboardingDone: profile?.onboardingDone === true,
      notificationsEnabled: profile?.notificationsEnabled,
      locationEnabled: profile?.locationEnabled,
      autoCheckin: profile?.autoCheckin,
      variant: profile?.checkinVariant,
    };
  });
  const rows = events.docs.flatMap((event) => {
    const data = event.data();
    const timestamp = data.timestamp instanceof Timestamp ? data.timestamp.toMillis() : data.timestamp;
    if (typeof data.uid !== "string" || typeof data.eventName !== "string" || typeof timestamp !== "number" || !Number.isFinite(timestamp)) return [];
    return [Object.fromEntries(Object.entries(data).map(([key, value]) => [
      key, value instanceof Timestamp ? value.toMillis() : value,
    ])) as UsageEvent];
  });
  const uids: unknown = team.data()?.uids;
  return {
    now: Date.now(), people, rows,
    team: Array.isArray(uids) ? uids.filter((uid) => typeof uid === "string") : [],
    courts: Object.fromEntries(courts.docs.map((court) => [court.id, String(court.data().name ?? "Unknown")])),
    missingHours: courts.docs.filter((court) => !Array.isArray(court.data().openingHours) || !court.data().openingHours.length).length,
  };
}

export function downloadAnalytics(usage: ReturnType<typeof selectUsage>, data: Awaited<ReturnType<typeof loadUsage>>) {
  const files = analyticsCsv(usage.participants, usage.events, data.courts, usage, data.missingHours);
  for (const [name, csv] of Object.entries(files)) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

