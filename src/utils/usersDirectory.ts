import type { Sport, UserProfile } from "../types/types.ts";
import { isCheckinVariant } from "./abTest.ts";
import { onboardingComplete, resumeStep } from "./onboarding.ts";

export interface DirectoryProfileInput {
  uid: string;
  firstName?: unknown;
  lastName?: unknown;
  sports?: unknown;
  skillLevels?: unknown;
  locationEnabled?: unknown;
  checkinVariant?: unknown;
  onboardingDone?: unknown;
  email?: unknown;
}

export interface DirectoryAuthInput {
  uid: string;
  email: string | null;
  lastSignInAt: number | null;
}

export interface DirectoryEventInput {
  uid: string;
  timestamp: number;
}

export interface UserDirectoryRow {
  uid: string;
  name: string;
  email: string;
  onboardingStatus: "Done" | "Step 1 of 3" | "Step 2 of 3" | "Step 3 of 3";
  onboardingComplete: boolean;
  abGroup: "auto_on" | "auto_off" | "—";
  sportsAndSkill: string;
  lastActiveAt: number | null;
  isTeam: boolean;
}

export type UsersRoleFilter = "all" | "players" | "team";

const SPORT_LABELS: Record<Sport, string> = {
  tennis: "Tennis",
  pickleball: "Pickleball",
};

export function formatSportsAndSkill(
  sports: unknown,
  skillLevels: unknown,
): string {
  const list = Array.isArray(sports)
    ? sports.filter((item): item is Sport => item === "tennis" || item === "pickleball")
    : [];
  if (!list.length) return "—";
  const skills = skillLevels && typeof skillLevels === "object"
    ? skillLevels as Record<string, unknown>
    : {};
  return list.map((sport) => {
    const label = SPORT_LABELS[sport];
    const value = skills[sport];
    if (value === "any") return `${label} Any`;
    if (typeof value === "number" && Number.isFinite(value)) return `${label} ${value.toFixed(1)}`;
    return label;
  }).join(" · ");
}

function normalizeProfile(raw: DirectoryProfileInput): UserProfile {
  const sports = Array.isArray(raw.sports)
    ? raw.sports.filter((item): item is Sport => item === "tennis" || item === "pickleball")
    : [];
  const skillLevels = raw.skillLevels && typeof raw.skillLevels === "object"
    ? raw.skillLevels as UserProfile["skillLevels"]
    : {};
  return {
    firstName: typeof raw.firstName === "string" ? raw.firstName.trim() : "",
    lastName: typeof raw.lastName === "string" ? raw.lastName.trim() : "",
    sports,
    skillLevels,
    locationEnabled: typeof raw.locationEnabled === "boolean" ? raw.locationEnabled : undefined,
    checkinVariant: isCheckinVariant(raw.checkinVariant) ? raw.checkinVariant : undefined,
    onboardingDone: raw.onboardingDone === true,
  };
}

export function buildUsersDirectory({
  profiles,
  authUsers,
  events,
  teamUids,
}: {
  profiles: DirectoryProfileInput[];
  authUsers: DirectoryAuthInput[];
  events: DirectoryEventInput[];
  teamUids: Iterable<string>;
}): UserDirectoryRow[] {
  const team = new Set(teamUids);
  const authByUid = new Map(authUsers.map((user) => [user.uid, user]));
  const lastEventByUid = new Map<string, number>();
  for (const event of events) {
    if (!Number.isFinite(event.timestamp)) continue;
    const prev = lastEventByUid.get(event.uid);
    if (prev === undefined || event.timestamp > prev) {
      lastEventByUid.set(event.uid, event.timestamp);
    }
  }

  return profiles.map((raw) => {
    const profile = normalizeProfile(raw);
    const complete = onboardingComplete(profile);
    const onboardingStatus: UserDirectoryRow["onboardingStatus"] = complete
      ? "Done"
      : `Step ${resumeStep(profile)} of 3`;
    const authUser = authByUid.get(raw.uid);
    const email = authUser?.email ?? (typeof raw.email === "string" && raw.email ? raw.email : "—");
    const authLastSignIn = authUser && typeof authUser.lastSignInAt === "number" && Number.isFinite(authUser.lastSignInAt)
      ? authUser.lastSignInAt
      : null;
    const eventLastActive = lastEventByUid.get(raw.uid) ?? null;
    const lastActiveAt = authLastSignIn === null && eventLastActive === null
      ? null
      : Math.max(authLastSignIn ?? -Infinity, eventLastActive ?? -Infinity);
    const name = `${profile.firstName} ${profile.lastName}`.trim() || "Unknown player";

    return {
      uid: raw.uid,
      name,
      email,
      onboardingStatus,
      onboardingComplete: complete,
      abGroup: profile.checkinVariant ?? ("—" as const),
      sportsAndSkill: formatSportsAndSkill(profile.sports, profile.skillLevels),
      lastActiveAt,
      isTeam: team.has(raw.uid),
    };
  }).sort((a, b) =>
    Number(b.isTeam) - Number(a.isTeam)
    || (b.lastActiveAt ?? -Infinity) - (a.lastActiveAt ?? -Infinity)
    || a.name.localeCompare(b.name)
    || a.uid.localeCompare(b.uid),
  );
}

export function filterUsersDirectory(
  rows: UserDirectoryRow[],
  filter: UsersRoleFilter,
  query: string,
) {
  const trimmed = query.trim().toLowerCase();
  const counts = {
    all: rows.length,
    players: rows.filter((row) => !row.isTeam).length,
    team: rows.filter((row) => row.isTeam).length,
  };
  const items = rows.filter((row) => {
    if (filter === "players" && row.isTeam) return false;
    if (filter === "team" && !row.isTeam) return false;
    if (!trimmed) return true;
    return row.name.toLowerCase().includes(trimmed) || row.email.toLowerCase().includes(trimmed);
  });
  return { items, counts };
}
