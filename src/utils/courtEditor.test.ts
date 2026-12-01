import { expect, it } from "vitest";
import courts from "../../scripts/courts.json";
import { missingCourtDetails, parseCourtCount, validateCourtHours } from "./courtEditor";

it("matches the missing details in the 58-court inventory", () => {
  const missing = courts.map(missingCourtDetails);
  expect(courts).toHaveLength(58);
  expect(missing.filter((fields) => fields.length)).toHaveLength(52);
  for (const [field, count] of [["Hours", 49], ["Lights", 19], ["Walk-on rules", 10], ["Reservation info", 10]] as const) {
    expect(missing.filter((fields) => fields.includes(field))).toHaveLength(count);
  }
});

it("accepts zero and whole counts, preserves unknown, and rejects invalid counts", () => {
  expect(["0", "12", "", "-1", "1.5", "2e1", "9007199254740992"].map(parseCourtCount))
    .toEqual([0, 12, null, undefined, undefined, undefined, undefined]);
});

it("validates day groups and times in the player app's format", () => {
  expect(validateCourtHours([{ days: "Fri–Mon", open: "09:00", close: "23:00" }])).toBe(true);
  for (const row of [
    { days: "Funday", open: "09:00", close: "23:00" },
    { days: "Daily", open: "25:00", close: "23:00" },
    { days: "Daily", open: "10:00", close: "10:00" },
  ]) expect(validateCourtHours([row])).toBe(false);
});

it("treats omitted fields as unknown and keeps zero and false as known", () => {
  expect(missingCourtDetails({})).toEqual([
    "Hours", "Lights", "Walk-on rules", "Reservation info", "Surface", "Tennis courts", "Pickleball courts", "Pickleball lines",
  ]);
  expect(missingCourtDetails({
    openingHours: [{ days: "Daily", open: "07:00", close: "22:00" }],
    hasLights: false, walkOnRules: "Walk in", reservationInfo: "None", surfaces: ["Hard"],
    tennisCourts: 0, pickleballCourts: 0, pickleballLines: false,
  })).toEqual([]);
});

it("accepts seven hours rows and rejects an eighth", () => {
  const hours = Array.from({ length: 7 }, () => ({ days: "Daily", open: "07:00", close: "22:00" }));
  expect(validateCourtHours(hours)).toBe(true);
  expect(validateCourtHours([...hours, hours[0]])).toBe(false);
});
