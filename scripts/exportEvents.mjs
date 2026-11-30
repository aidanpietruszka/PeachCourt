import { resolve } from "node:path";
import { analyticsCsv } from "../src/utils/analyticsCsv.ts";
import { selectUsage } from "../src/utils/usageStats.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  includeInExport,
} from "../src/utils/exportStats.ts";

const USAGE =
  "Usage: npm run export -- --since YYYY-MM-DD [--round sprint4|sprint5|all --days 7|14|30] [--exclude team1@x.com,team2@y.com]";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function signUpMethod(user) {
  const providers = user.providerData.map((provider) => provider.providerId);
  if (providers.includes("google.com")) {
    return "google";
  }
  if (providers.includes("password")) {
    return "email";
  }
  return providers.length === 0 ? "guest" : providers.join("+");
}

function plainValues(data) {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      value instanceof Timestamp ? value.toMillis() : value,
    ]),
  );
}

const { values } = parseArgs({
  options: {
    since: { type: "string" },
    exclude: { type: "string", default: "" },
    round: { type: "string" },
    days: { type: "string", default: "14" },
    "as-of": { type: "string" },
    out: { type: "string" },
  },
});

if (values.round && (!["sprint4", "sprint5", "all"].includes(values.round) || !["7", "14", "30"].includes(values.days))) fail(USAGE);

if ((!values.since && !values.round) || (values.since && !/^\d{4}-\d{2}-\d{2}$/.test(values.since))) {
  fail(USAGE);
}
const since = values.since ? new Date(`${values.since}T00:00:00`) : new Date(0);
if (Number.isNaN(since.getTime())) {
  fail(USAGE);
}

const now = values["as-of"] ? Date.parse(values["as-of"]) : Date.now();
if (!Number.isFinite(now)) fail(USAGE);
const keyUrl = new URL("./serviceAccountKey.json", import.meta.url);
const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
if (Boolean(process.env.FIRESTORE_EMULATOR_HOST) !== Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
  fail("Both Auth and Firestore emulator hosts are required.");
}
if (!emulator && !existsSync(keyUrl)) fail("Missing scripts/serviceAccountKey.json");

const excludedEmails = new Set(
  values.exclude
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

initializeApp(emulator ? { projectId: "demo-peachcourt" } : { credential: cert(JSON.parse(readFileSync(keyUrl, "utf8"))) });
const db = getFirestore();

const users = [];
let pageToken;
do {
  const page = await getAuth().listUsers(1000, pageToken);
  users.push(...page.users);
  pageToken = page.pageToken;
} while (pageToken);

const teamAccounts = (await db.doc("config/teamAccounts").get()).data()?.uids;
const teamUids = new Set(Array.isArray(teamAccounts) ? teamAccounts : []);
const foundEmails = new Set();
users.forEach((user) => {
  const email = user.email?.toLowerCase();
  if (email && excludedEmails.has(email)) {
    teamUids.add(user.uid);
    foundEmails.add(email);
  }
});
const missingEmails = [...excludedEmails].filter(
  (email) => !foundEmails.has(email),
);
if (missingEmails.length > 0) {
  console.warn(`No account found for: ${missingEmails.join(", ")}`);
}

const courtsSnapshot = await db.collection("courts").get();
const courtNames = Object.fromEntries(
  courtsSnapshot.docs.map((court) => [
    court.id,
    court.data().name ?? "Unknown",
  ]),
);

const usersSnapshot = await db.collection("users").get();
const profilesByUid = new Map(
  usersSnapshot.docs.map((item) => [item.id, item.data()]),
);

const eventsCollection = db.collection("events");
const eventsSnapshot = await (values.round ? eventsCollection : eventsCollection.where("timestamp", ">=", Timestamp.fromDate(since))).get();
const rawEvents = eventsSnapshot.docs
  .map((item) => plainValues(item.data()))
  .filter((event) => includeInExport(event, teamUids));

const usersByUid = new Map(users.map((user) => [user.uid, user]));
const testerUids = new Set(
  rawEvents
    .filter((event) => !teamUids.has(event.uid))
    .map((event) => event.uid),
);
users.forEach((user) => {
  const created = Date.parse(user.metadata.creationTime);
  if (!teamUids.has(user.uid) && created >= since.getTime()) {
    testerUids.add(user.uid);
  }
});

const testers = [...testerUids]
  .map((uid) => {
    const user = usersByUid.get(uid);
    return {
      uid,
      signedUpAt: user ? Date.parse(user.metadata.creationTime) : null,
      method: user ? signUpMethod(user) : "Unknown",
      variant: profilesByUid.get(uid)?.checkinVariant ?? null,
      locationEnabled: profilesByUid.get(uid)?.locationEnabled ?? null,
      autoCheckin: profilesByUid.get(uid)?.autoCheckin ?? null,
    };
  })
  .sort(
    (a, b) =>
      (a.signedUpAt ?? Number.MAX_SAFE_INTEGER) -
        (b.signedUpAt ?? Number.MAX_SAFE_INTEGER) || a.uid.localeCompare(b.uid),
  );

const width = Math.max(2, String(testers.length).length);
const participantIds = new Map(
  testers.map((tester, index) => [
    tester.uid,
    `P${String(index + 1).padStart(width, "0")}`,
  ]),
);
const participants = testers.map((tester) => ({
  id: participantIds.get(tester.uid),
  signedUpAt: tester.signedUpAt,
  method: tester.method,
  variant: tester.variant,
  locationEnabled: tester.locationEnabled,
  autoCheckin: tester.autoCheckin,
}));

const events = rawEvents
  .map(({ uid, ...event }) => ({
    ...event,
    participant: participantIds.get(uid) ?? "team",
  }))
  .sort((a, b) => a.timestamp - b.timestamp);

const outputDir = values.out ? resolve(values.out) : new URL("../exports/", import.meta.url);
mkdirSync(outputDir, { recursive: true });
const usage = values.round ? selectUsage(
  users.map((user) => {
    const profile = profilesByUid.get(user.uid);
    return {
      uid: user.uid, signedUpAt: Date.parse(user.metadata.creationTime), method: signUpMethod(user),
      onboardingDone: profile?.onboardingDone, notificationsEnabled: profile?.notificationsEnabled,
      variant: profile?.checkinVariant, locationEnabled: profile?.locationEnabled, autoCheckin: profile?.autoCheckin,
    };
  }),
  rawEvents, teamUids, values.round, Number(values.days), now, since.getTime(),
) : undefined;
for (const [name, contents] of Object.entries(analyticsCsv(
  usage?.participants ?? participants, usage?.events ?? events, courtNames, usage,
  courtsSnapshot.docs.filter((court) => !Array.isArray(court.data().openingHours) || !court.data().openingHours.length).length,
))) {
  writeFileSync(typeof outputDir === "string" ? resolve(outputDir, name) : new URL(name, outputDir), contents);
}

console.log(
  `Exported ${(usage?.events ?? events).length} events from ${(usage?.participants ?? participants).length} testers.`,
);
console.log(`Team accounts left out: ${teamUids.size}`);
console.log(
  "Files: exports/events.csv, exports/participants.csv, exports/summary.csv",
);
