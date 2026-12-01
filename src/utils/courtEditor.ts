import type { Court, OpeningHours } from "../types/types";
import { parseDayGroup, SURFACES } from "./courtFilters";
import { timeToMinutes } from "./courts";

export const courtSurfaces = SURFACES;
export const maxHoursRows = 7;

export function missingCourtDetails(court: Partial<Court>): string[] {
  return [
    [!court.openingHours?.length, "Hours"],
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
