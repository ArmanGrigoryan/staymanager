// Pure hotel rules (no database access) so they are easy to test. Money is integer cents; dates are "YYYY-MM-DD" strings.
// A stay runs from the check-in date to the check-out date: the check-out day is NOT a night (10th to 12th = 2 nights).

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(ms(d)) && new Date(ms(d)).toISOString().slice(0, 10) === d;
export const nightsBetween = (checkIn: string, checkOut: string) => Math.round((ms(checkOut) - ms(checkIn)) / DAY);

/** The dates of the nights of a stay (the check-in date up to the day before check-out). */
export const nightDates = (checkIn: string, nights: number) => Array.from({ length: nights }, (_, i) => addDays(checkIn, i));

export const MAX_GUESTS = 8;
export const MAX_AHEAD = 365;

export type StayCheck = "OK" | "BAD_DATE" | "ORDER" | "PAST" | "BAD_GUESTS" | "TOO_LONG" | "TOO_FAR";

/** A stay may start today, needs at least one night, at most `maxNights`, 1 to 8 guests, and must start within a year. */
export function checkStay(checkIn: string, checkOut: string, guests: number, today: string, maxNights = 14): StayCheck {
  if (!isDate(checkIn) || !isDate(checkOut)) return "BAD_DATE";
  if (checkOut <= checkIn) return "ORDER";
  if (checkIn < today) return "PAST";
  if (!Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) return "BAD_GUESTS";
  if (nightsBetween(checkIn, checkOut) > maxNights) return "TOO_LONG";
  if (checkIn > addDays(today, MAX_AHEAD)) return "TOO_FAR";
  return "OK";
}

/** Friday and Saturday nights are weekend nights (the guest sleeps there on the following day). */
export const isWeekendNight = (date: string) => {
  const dow = new Date(ms(date)).getUTCDay(); // 0 = Sunday
  return dow === 5 || dow === 6;
};

export type Night = { date: string; cents: number; weekend: boolean };
export type StayPrice = { nights: Night[]; accommodationCents: number; taxCents: number; totalCents: number };

/**
 * Price of a stay: the room's nightly rate, +weekendPct on Friday and Saturday nights (each night rounded to whole cents),
 * plus a city tax per guest per night.
 */
export function stayPrice(i: { checkIn: string; nights: number; nightlyCents: number; weekendPct: number; taxCents: number; guests: number }): StayPrice {
  const nights = nightDates(i.checkIn, i.nights).map((date): Night => {
    const weekend = isWeekendNight(date);
    return { date, weekend, cents: weekend ? Math.round((i.nightlyCents * (100 + i.weekendPct)) / 100) : i.nightlyCents };
  });
  const accommodationCents = nights.reduce((s, n) => s + n.cents, 0);
  const taxCents = i.taxCents * i.guests * i.nights;
  return { nights, accommodationCents, taxCents, totalCents: accommodationCents + taxCents };
}

/** Half-open ranges [aIn, aOut) and [bIn, bOut) overlap when each starts before the other leaves. Same-day turnover does not overlap. */
export const overlaps = (aIn: string, aOut: string, bIn: string, bOut: string) => aIn < bOut && bIn < aOut;

/** Does any night of the stay fall inside a blackout (inclusive dates)? */
export const hitsBlackout = (checkIn: string, checkOut: string, blackouts: { from: string; to: string }[]) =>
  blackouts.some((b) => overlaps(checkIn, checkOut, b.from, addDays(b.to, 1)));

/** Cancelling at least `freeDays` days before check-in is free; later costs the first night. */
export function cancellationFee(firstNightCents: number, checkIn: string, today: string, freeDays: number) {
  const before = Math.round((ms(checkIn) - ms(today)) / DAY);
  return before >= freeDays ? 0 : firstNightCents;
}

export type ResStatus = "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED";
export type Housekeeping = "DIRTY" | "CLEANING" | "INSPECTED" | "READY";
export type MoveCheck = "OK" | "BAD_TRANSITION" | "TOO_EARLY" | "TOO_LATE";

/** CONFIRMED -> CHECKED_IN (from the check-in date, before the check-out date) -> CHECKED_OUT, or CONFIRMED -> CANCELLED. */
export function checkMove(from: ResStatus, to: ResStatus, checkIn: string, checkOut: string, today: string): MoveCheck {
  if (from === "CONFIRMED" && to === "CHECKED_IN") return today < checkIn ? "TOO_EARLY" : today >= checkOut ? "TOO_LATE" : "OK";
  if (from === "CONFIRMED" && to === "CANCELLED") return "OK";
  if (from === "CHECKED_IN" && to === "CHECKED_OUT") return "OK";
  return "BAD_TRANSITION";
}

/** Housekeeping moves one step at a time: dirty -> cleaning -> inspected -> ready. */
export function nextHousekeeping(s: Housekeeping): Housekeeping | null {
  return s === "DIRTY" ? "CLEANING" : s === "CLEANING" ? "INSPECTED" : s === "INSPECTED" ? "READY" : null;
}

export type CheckInBlock = "OK" | "OUT_OF_SERVICE" | "NOT_READY";
/** A guest can only be checked in to a room that is in service and ready (cleaned and inspected). */
export function roomCheckInStatus(housekeeping: Housekeeping, outOfService: boolean): CheckInBlock {
  if (outOfService) return "OUT_OF_SERVICE";
  return housekeeping === "READY" ? "OK" : "NOT_READY";
}

/** Share of rooms occupied, as a whole percentage. Out-of-service rooms do not count as sellable. */
export const occupancyPct = (occupiedRooms: number, sellableRooms: number) => (sellableRooms <= 0 ? 0 : Math.round((occupiedRooms / sellableRooms) * 100));

/** Is the stay in house on this night? (check-in <= night < check-out) */
export const occupiesNight = (checkIn: string, checkOut: string, night: string) => checkIn <= night && night < checkOut;

export const dayList = (start: string, n: number) => Array.from({ length: n }, (_, i) => addDays(start, i));
export const validEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const slugify = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export const AMENITIES = ["wifi", "breakfast", "tv", "desk", "balcony", "kettle", "ac", "bathtub"] as const;
