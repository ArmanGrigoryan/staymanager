import { describe, expect, it } from "vitest";
import { addDays, cancellationFee, checkMove, checkStay, hitsBlackout, isDate, isWeekendNight, nextHousekeeping, nightDates, nightsBetween, occupancyPct, occupiesNight, overlaps, roomCheckInStatus, slugify, stayPrice } from "./rules";

describe("nights", () => {
  it("the check-out day is not a night; month, year and leap-day crossings", () => {
    expect(nightsBetween("2030-03-10", "2030-03-12")).toBe(2);
    expect(nightsBetween("2030-01-31", "2030-02-02")).toBe(2);
    expect(nightsBetween("2030-12-31", "2031-01-02")).toBe(2);
    expect(nightsBetween("2032-02-28", "2032-03-01")).toBe(2); // leap year
    expect(nightDates("2030-03-10", 3)).toEqual(["2030-03-10", "2030-03-11", "2030-03-12"]);
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
    expect(isDate("2030-02-30")).toBe(false);
  });
});

describe("stay validation", () => {
  const today = "2030-06-01";
  it("accepts a stay starting today", () => expect(checkStay("2030-06-01", "2030-06-02", 2, today)).toBe("OK"));
  it("rejects the past, wrong order, zero nights and bad dates", () => {
    expect(checkStay("2030-05-31", "2030-06-02", 2, today)).toBe("PAST");
    expect(checkStay("2030-06-05", "2030-06-05", 2, today)).toBe("ORDER");
    expect(checkStay("2030-06-05", "2030-06-04", 2, today)).toBe("ORDER");
    expect(checkStay("2030-13-05", "2030-06-04", 2, today)).toBe("BAD_DATE");
  });
  it("guests 1 to 8, at most 14 nights, within a year", () => {
    expect(checkStay("2030-06-02", "2030-06-03", 0, today)).toBe("BAD_GUESTS");
    expect(checkStay("2030-06-02", "2030-06-03", 9, today)).toBe("BAD_GUESTS");
    expect(checkStay("2030-06-02", "2030-06-03", 1.5, today)).toBe("BAD_GUESTS");
    expect(checkStay("2030-06-02", "2030-06-16", 2, today)).toBe("OK"); // 14 nights
    expect(checkStay("2030-06-02", "2030-06-17", 2, today)).toBe("TOO_LONG"); // 15 nights
    expect(checkStay(addDays(today, 365), addDays(today, 366), 2, today)).toBe("OK");
    expect(checkStay(addDays(today, 366), addDays(today, 367), 2, today)).toBe("TOO_FAR");
  });
});

describe("price", () => {
  it("Friday and Saturday are weekend nights", () => {
    expect(isWeekendNight("2030-06-07")).toBe(true); // Friday
    expect(isWeekendNight("2030-06-08")).toBe(true); // Saturday
    expect(isWeekendNight("2030-06-09")).toBe(false); // Sunday
    expect(isWeekendNight("2030-06-06")).toBe(false); // Thursday
  });
  it("2 weekday nights at 85.00 for 2 guests with 2.50 city tax", () => {
    // Mon 3 June 2030 -> Wed 5 June: 170.00 + tax 2.50 x 2 x 2 = 10.00
    const p = stayPrice({ checkIn: "2030-06-03", nights: 2, nightlyCents: 8500, weekendPct: 15, taxCents: 250, guests: 2 });
    expect([p.accommodationCents, p.taxCents, p.totalCents]).toEqual([17000, 1000, 18000]);
  });
  it("a Thursday-to-Sunday stay has two weekend nights at +15%", () => {
    // Thu 6, Fri 7, Sat 8 -> Sun 9: 85.00 + 97.75 + 97.75 = 280.50 ; tax 2.50 x 1 x 3 = 7.50
    const p = stayPrice({ checkIn: "2030-06-06", nights: 3, nightlyCents: 8500, weekendPct: 15, taxCents: 250, guests: 1 });
    expect(p.nights.map((n) => n.cents)).toEqual([8500, 9775, 9775]);
    expect(p.nights.map((n) => n.weekend)).toEqual([false, true, true]);
    expect([p.accommodationCents, p.taxCents, p.totalCents]).toEqual([28050, 750, 28800]);
  });
  it("rounds each weekend night to whole cents", () => {
    const p = stayPrice({ checkIn: "2030-06-07", nights: 1, nightlyCents: 3333, weekendPct: 15, taxCents: 0, guests: 1 });
    expect(p.accommodationCents).toBe(Math.round((3333 * 115) / 100));
  });
});

describe("overlap and blackouts", () => {
  it("same-day turnover does not overlap; sharing a night does", () => {
    expect(overlaps("2030-01-10", "2030-01-12", "2030-01-12", "2030-01-14")).toBe(false);
    expect(overlaps("2030-01-10", "2030-01-12", "2030-01-11", "2030-01-13")).toBe(true);
    expect(overlaps("2030-01-10", "2030-01-12", "2030-01-08", "2030-01-10")).toBe(false);
    expect(overlaps("2030-01-10", "2030-01-15", "2030-01-11", "2030-01-12")).toBe(true);
  });
  it("a night inside a blackout blocks the stay; leaving on the first blackout day is fine", () => {
    const b = [{ from: "2030-02-10", to: "2030-02-12" }];
    expect(hitsBlackout("2030-02-09", "2030-02-11", b)).toBe(true);
    expect(hitsBlackout("2030-02-08", "2030-02-10", b)).toBe(false); // leaves the morning the closure starts
    expect(hitsBlackout("2030-02-12", "2030-02-14", b)).toBe(true); // 12th is the last blackout night
    expect(hitsBlackout("2030-02-13", "2030-02-14", b)).toBe(false);
    expect(hitsBlackout("2030-02-01", "2030-02-28", b)).toBe(true);
  });
  it("in-house nights", () => {
    expect(occupiesNight("2030-01-10", "2030-01-12", "2030-01-10")).toBe(true);
    expect(occupiesNight("2030-01-10", "2030-01-12", "2030-01-11")).toBe(true);
    expect(occupiesNight("2030-01-10", "2030-01-12", "2030-01-12")).toBe(false);
  });
});

describe("cancellation, workflow, housekeeping", () => {
  it("free until 3 days before check-in; later costs the first night", () => {
    expect(cancellationFee(9775, "2030-06-10", "2030-06-07", 3)).toBe(0);
    expect(cancellationFee(9775, "2030-06-10", "2030-06-08", 3)).toBe(9775);
    expect(cancellationFee(9775, "2030-06-10", "2030-06-10", 3)).toBe(9775);
  });
  it("check-in from the arrival date until the day before departure", () => {
    expect(checkMove("CONFIRMED", "CHECKED_IN", "2030-06-10", "2030-06-12", "2030-06-09")).toBe("TOO_EARLY");
    expect(checkMove("CONFIRMED", "CHECKED_IN", "2030-06-10", "2030-06-12", "2030-06-10")).toBe("OK");
    expect(checkMove("CONFIRMED", "CHECKED_IN", "2030-06-10", "2030-06-12", "2030-06-11")).toBe("OK");
    expect(checkMove("CONFIRMED", "CHECKED_IN", "2030-06-10", "2030-06-12", "2030-06-12")).toBe("TOO_LATE");
    expect(checkMove("CHECKED_IN", "CHECKED_OUT", "2030-06-10", "2030-06-12", "2030-06-12")).toBe("OK");
    expect(checkMove("CONFIRMED", "CHECKED_OUT", "2030-06-10", "2030-06-12", "2030-06-12")).toBe("BAD_TRANSITION");
    expect(checkMove("CHECKED_IN", "CANCELLED", "2030-06-10", "2030-06-12", "2030-06-11")).toBe("BAD_TRANSITION");
    expect(checkMove("CANCELLED", "CONFIRMED", "2030-06-10", "2030-06-12", "2030-06-09")).toBe("BAD_TRANSITION");
  });
  it("housekeeping goes dirty -> cleaning -> inspected -> ready, one step at a time", () => {
    expect(nextHousekeeping("DIRTY")).toBe("CLEANING");
    expect(nextHousekeeping("CLEANING")).toBe("INSPECTED");
    expect(nextHousekeeping("INSPECTED")).toBe("READY");
    expect(nextHousekeeping("READY")).toBeNull();
  });
  it("only ready rooms in service can receive a guest", () => {
    expect(roomCheckInStatus("READY", false)).toBe("OK");
    expect(roomCheckInStatus("DIRTY", false)).toBe("NOT_READY");
    expect(roomCheckInStatus("CLEANING", false)).toBe("NOT_READY");
    expect(roomCheckInStatus("INSPECTED", false)).toBe("NOT_READY");
    expect(roomCheckInStatus("READY", true)).toBe("OUT_OF_SERVICE");
  });
  it("occupancy and slugs", () => {
    expect(occupancyPct(3, 6)).toBe(50);
    expect(occupancyPct(1, 3)).toBe(33);
    expect(occupancyPct(0, 0)).toBe(0);
    expect(slugify("Attic Suite & Bath")).toBe("attic-suite-bath");
  });
});
