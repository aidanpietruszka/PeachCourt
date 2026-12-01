import type { Court, OpeningHours } from "../types/types";
import { parseDayGroup, SURFACES } from "./courtFilters";
import { timeToMinutes } from "./courts";

export const courtSurfaces = SURFACES;
export const maxHoursRows = 7;

export function missingCourtDetails(court: Partial<Court>): string[] {
  return [
    [!editableCourtHours(court.openingHours).length, "Hours"],
    [court.hasLights == null, "Lights"],
    [!court.walkOnRules?.trim(), "Walk-on rules"],
    [!court.reservationInfo?.trim(), "Reservation info"],
    [!court.surfaces?.length, "Surface"],
    [court.tennisCourts == null, "Tennis courts"],
    [court.pickleballCourts == null, "Pickleball courts"],
    [court.pickleballLines == null, "Pickleball lines"],
  ].flatMap(([missing, label]) => missing ? [String(label)] : []);
}

export function parseCourtCount(input: string): number | null | undefined {
  const value = input.trim();
  if (value === "") return null;
  const integer = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(integer) ? integer : undefined;
}

export function validateCourtHours(hours: OpeningHours[]): boolean {
  return hours.length <= maxHoursRows && hours.every(({ days, open, close }) => {
    const start = timeToMinutes(open);
    const end = timeToMinutes(close);
    return parseDayGroup(days) !== null && start !== null && end !== null && start < end;
  });
}

export function editableCourtHours(hours: unknown): OpeningHours[] {
  return Array.isArray(hours) ? hours.filter((row): row is OpeningHours =>
    row != null && typeof row.days === "string" && typeof row.open === "string" && typeof row.close === "string") : [];
}

export function mergeCourtHours(base: OpeningHours[], draft: OpeningHours[], current: OpeningHours[]): OpeningHours[] | null {
  const key = ({ days, open, close }: OpeningHours) => JSON.stringify([days, open, close]);
  if (current.map(key).join() === base.map(key).join()) return draft;
  const baseline = new Set(base.map(key));
  const draftKeys = new Set(draft.map(key));
  const currentKeys = new Set(current.map(key));
  if (base.some((row) => !draftKeys.has(key(row)) || !currentKeys.has(key(row)))) return null;
  const added = draft.filter((row) => !baseline.has(key(row)) && !currentKeys.has(key(row)));
  const concurrent = current.filter((row) => !baseline.has(key(row)));
  if (added.some((row) => concurrent.some((other) =>
    [...(parseDayGroup(row.days) ?? [])].some((day) => parseDayGroup(other.days)?.has(day))))) return null;
  const merged = [...current, ...added];
  return validateCourtHours(merged) ? merged : null;
}
