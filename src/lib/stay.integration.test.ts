import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { StayError, addBlackout, advanceHousekeeping, book, cancelReservation, checkIn, checkOut, createRoom, createRoomType, isOverlapError, removeBlackout, roomTimeline, searchRooms, setOutOfService, updateRoomType } from "@/lib/stay";

// All test bookings use a fixed "today" far in the future, so they can never touch the demo reservations.
const T = "2040-01-01"; // a Sunday
const d = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const tag = `T${Date.now() % 100000}`;
const emailDomain = "@stay-test.example";
let counter = 0;
const typeIds: string[] = [];

const guest = (over: Record<string, unknown> = {}) => ({ guestName: "Test Guest", guestEmail: `guest${emailDomain}`, guests: 2, ...over });
/** A new room type with `rooms` rooms (codes <tag><n><letter>). */
async function hotel(rooms = 1, capacity = 2, nightly = 10000) {
  const n = ++counter;
  const t = await createRoomType({ name: `Test type ${tag}-${n}`, capacity, nightlyCents: nightly }, "test");
  typeIds.push(t.id);
  const ids: string[] = [];
  for (let k = 0; k < rooms; k++) ids.push((await createRoom(t.id, `${tag.slice(1)}${n}${String.fromCharCode(65 + k)}`, "test")).id);
  return { typeId: t.id, rooms: ids };
}
const stay = (typeId: string, from: number, to: number, over: Record<string, unknown> = {}) => book({ ...guest(), roomTypeId: typeId, checkIn: d(from), checkOut: d(to), ...over }, "test", T);
/** Marks a room ready (housekeeping done) so a guest can be checked in. */
const makeReady = (roomId: string) => db.room.update({ where: { id: roomId }, data: { housekeeping: "READY" } });

beforeAll(async () => {
  await db.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
});
afterAll(async () => {
  const rooms = await db.room.findMany({ where: { typeId: { in: typeIds } }, select: { id: true } });
  await db.reservation.deleteMany({ where: { roomId: { in: rooms.map((r) => r.id) } } });
  await db.guest.deleteMany({ where: { email: { endsWith: emailDomain } } });
  await db.blackout.deleteMany({ where: { reason: { startsWith: "Test" } } });
  await db.roomType.deleteMany({ where: { id: { in: typeIds } } });
  await db.activityLog.deleteMany({ where: { actor: { in: ["test", "guest"] } } });
  await db.$disconnect();
});

describe("booking and overlap", () => {
  it("books the first free room and recomputes the price on the server", async () => {
    const h = await hotel(2, 2, 10000);
    // Sun 2040-01-01 .. Wed 2040-01-04 = 3 weekday nights (Sun, Mon, Tue): 300.00 + tax 2.50 x 2 guests x 3 nights = 15.00
    const r = await stay(h.typeId, 0, 3, { accommodationCents: 1, totalCents: 1 }); // client prices are ignored
    expect(r.roomId).toBe(h.rooms[0]);
    expect([r.nights, r.accommodationCents, r.taxCents, r.totalCents, r.firstNightCents, r.status]).toEqual([3, 30000, 1500, 31500, 10000, "CONFIRMED"]);
  });
  it("weekend nights cost 15% more", async () => {
    const h = await hotel(1, 2, 10000);
    // Thu 2040-01-05 (night 4), Fri 6, Sat 7 -> Sun 8: 100.00 + 115.00 + 115.00
    const r = await stay(h.typeId, 4, 7);
    expect(r.accommodationCents).toBe(10000 + 11500 + 11500);
  });
  it("an overlapping request goes to the next room; when all rooms are taken it is refused", async () => {
    const h = await hotel(2);
    const a = await stay(h.typeId, 10, 13);
    const b = await stay(h.typeId, 11, 14);
    expect(a.roomId).not.toBe(b.roomId);
    await expect(stay(h.typeId, 12, 15)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
  it("same-day turnover is allowed: leaving on the 13th, arriving on the 13th", async () => {
    const h = await hotel(1);
    await stay(h.typeId, 20, 23);
    await stay(h.typeId, 23, 25);
    await stay(h.typeId, 18, 20);
    await expect(stay(h.typeId, 22, 24)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
  it("staff can book a specific room; a taken or out-of-service room is refused", async () => {
    const h = await hotel(2);
    await book({ ...guest(), roomId: h.rooms[1], checkIn: d(30), checkOut: d(32) }, "staff", T);
    await expect(book({ ...guest(), roomId: h.rooms[1], checkIn: d(31), checkOut: d(33) }, "staff", T)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await setOutOfService(h.rooms[0], true, "Broken window", "test", T);
    await expect(book({ ...guest(), roomId: h.rooms[0], checkIn: d(40), checkOut: d(41) }, "staff", T)).rejects.toMatchObject({ code: "OUT_OF_SERVICE" });
  });
  it("an out-of-service room is never assigned to a guest booking", async () => {
    const h = await hotel(2);
    await setOutOfService(h.rooms[0], true, "Leaking pipe", "test", T);
    const r = await stay(h.typeId, 50, 52);
    expect(r.roomId).toBe(h.rooms[1]);
    await expect(stay(h.typeId, 50, 52)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await setOutOfService(h.rooms[0], false, "", "test", T);
    const again = await stay(h.typeId, 50, 52);
    expect(again.roomId).toBe(h.rooms[0]);
  });
  it("the database itself refuses overlapping active stays", async () => {
    const h = await hotel(1);
    const first = await stay(h.typeId, 60, 63);
    const g = await db.guest.findFirstOrThrow({ where: { email: `guest${emailDomain}` } });
    let err: unknown;
    try {
      await db.reservation.create({ data: { token: `raw${tag}${counter}`, roomId: first.roomId, guestId: g.id, checkIn: new Date(`${d(62)}T00:00:00Z`), checkOut: new Date(`${d(65)}T00:00:00Z`), guests: 1, nights: 3, accommodationCents: 1, taxCents: 0, totalCents: 1 } });
    } catch (e) {
      err = e;
    }
    expect(isOverlapError(err)).toBe(true);
    expect(await db.reservation.count({ where: { roomId: first.roomId } })).toBe(1);
  });
  it("8 simultaneous requests for the last room: exactly one wins", async () => {
    const h = await hotel(1);
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => stay(h.typeId, 70, 72, { guestEmail: `race${i}${emailDomain}` })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const codes = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.code);
    expect(codes.every((c: string) => c === "UNAVAILABLE" || c === "CONFLICT")).toBe(true);
    expect(await db.reservation.count({ where: { roomId: h.rooms[0] } })).toBe(1);
  });
  it("capacity and validation", async () => {
    const h = await hotel(1, 2);
    await expect(stay(h.typeId, 80, 82, { guests: 3 })).rejects.toMatchObject({ code: "CAPACITY" });
    await expect(stay(h.typeId, 80, 82, { guests: 0 })).rejects.toMatchObject({ code: "BAD_GUESTS" });
    await expect(stay(h.typeId, -1, 2)).rejects.toMatchObject({ code: "PAST" });
    await expect(stay(h.typeId, 5, 5)).rejects.toMatchObject({ code: "ORDER" });
    await expect(stay(h.typeId, 5, 25)).rejects.toMatchObject({ code: "TOO_LONG" });
    await expect(stay(h.typeId, 400, 402)).rejects.toMatchObject({ code: "TOO_FAR" });
    await expect(stay(h.typeId, 5, 6, { guestEmail: "bad" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(book({ ...guest(), checkIn: d(5), checkOut: d(6) }, "test", T)).rejects.toMatchObject({ code: "INVALID" });
    expect(await db.reservation.count({ where: { roomId: h.rooms[0] } })).toBe(0);
    await stay(h.typeId, 0, 1); // today is allowed
  });
});

describe("availability search and blackouts", () => {
  it("counts free rooms per type and prices the stay; types that are too small are left out", async () => {
    const small = await hotel(1, 2, 10000);
    const family = await hotel(2, 4, 15000);
    await stay(family.typeId, 90, 92);
    const res = await searchRooms({ checkIn: d(90), checkOut: d(92), guests: 3 }, T);
    const mine = Object.fromEntries(res.map((r) => [r.type.id, r]));
    expect(mine[small.typeId]).toBeUndefined();
    expect(mine[family.typeId].free).toBe(1);
    expect(mine[family.typeId].nights).toBe(2);
    expect(mine[family.typeId].price.totalCents).toBe(2 * 15000 + 250 * 3 * 2 + (mine[family.typeId].price.nights.filter((n) => n.weekend).length * 2250));
  });
  it("a blackout blocks bookings and cannot cover an existing stay", async () => {
    const h = await hotel(1);
    const r = await stay(h.typeId, 100, 103);
    await expect(addBlackout(d(101), d(102), "Test closure over a stay", "test", T)).rejects.toMatchObject({ code: "CONFLICT" });
    const b = await addBlackout(d(110), d(112), "Test annual closure", "test", T);
    await expect(stay(h.typeId, 109, 111)).rejects.toMatchObject({ code: "BLACKOUT" });
    await stay(h.typeId, 108, 110); // leaves the morning the closure starts
    expect((await searchRooms({ checkIn: d(111), checkOut: d(113), guests: 1 }, T)).find((x) => x.type.id === h.typeId)?.free).toBe(0);
    await removeBlackout(b.id, "test");
    await stay(h.typeId, 111, 113); // bookable again once the blackout is gone
    expect(r.status).toBe("CONFIRMED");
  });
});

describe("cancellation", () => {
  it("free until 3 days before check-in, then the first night; the room is released", async () => {
    const h = await hotel(1, 2, 10000);
    const a = await stay(h.typeId, 120, 122);
    expect((await cancelReservation({ id: a.id }, "test", d(117))).feeCents).toBe(0);
    const b = await stay(h.typeId, 120, 122);
    expect((await cancelReservation({ token: b.token }, "guest", d(118))).feeCents).toBe(b.firstNightCents);
    expect((await db.reservation.findUniqueOrThrow({ where: { id: b.id } })).cancelFeeCents).toBe(b.firstNightCents);
    await expect(cancelReservation({ id: b.id }, "test", d(118))).rejects.toMatchObject({ code: "BAD_STATE" });
    await stay(h.typeId, 120, 122); // free again
  });
});

describe("check-in, check-out and housekeeping", () => {
  it("the demo workflow: book, block the room, check in, check out, clean it, offer it again", async () => {
    const h = await hotel(1);
    const room = h.rooms[0];
    const r = await stay(h.typeId, 130, 132);
    await expect(stay(h.typeId, 131, 133)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await expect(checkIn(r.id, "test", d(129))).rejects.toMatchObject({ code: "TOO_EARLY" });
    await checkIn(r.id, "test", d(130)); // new rooms start READY
    await expect(checkIn(r.id, "test", d(130))).rejects.toMatchObject({ code: "BAD_TRANSITION" });
    await expect(stay(h.typeId, 131, 133)).rejects.toMatchObject({ code: "UNAVAILABLE" }); // still in house
    await checkOut(r.id, "test", d(132));
    expect((await db.room.findUniqueOrThrow({ where: { id: room } })).housekeeping).toBe("DIRTY");
    // the next guest arrives the same day, but the room is not ready yet
    const next = await stay(h.typeId, 132, 134);
    await expect(checkIn(next.id, "test", d(132))).rejects.toMatchObject({ code: "NOT_READY" });
    expect(await advanceHousekeeping(room, "test")).toBe("CLEANING");
    await expect(checkIn(next.id, "test", d(132))).rejects.toMatchObject({ code: "NOT_READY" });
    expect(await advanceHousekeeping(room, "test")).toBe("INSPECTED");
    await expect(checkIn(next.id, "test", d(132))).rejects.toMatchObject({ code: "NOT_READY" });
    expect(await advanceHousekeeping(room, "test")).toBe("READY");
    await expect(advanceHousekeeping(room, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    await checkIn(next.id, "test", d(132));
    expect((await db.reservation.findUniqueOrThrow({ where: { id: next.id } })).status).toBe("CHECKED_IN");
  });
  it("cannot check in too late, after cancelling, into an out-of-service room, or skip to check-out", async () => {
    const h = await hotel(1);
    const r = await stay(h.typeId, 140, 142);
    await expect(checkOut(r.id, "test", d(140))).rejects.toMatchObject({ code: "BAD_TRANSITION" });
    await expect(checkIn(r.id, "test", d(142))).rejects.toMatchObject({ code: "TOO_LATE" });
    await db.room.update({ where: { id: h.rooms[0] }, data: { outOfService: true, oosReason: "Test" } });
    await expect(checkIn(r.id, "test", d(140))).rejects.toMatchObject({ code: "OUT_OF_SERVICE" });
    await db.room.update({ where: { id: h.rooms[0] }, data: { outOfService: false, oosReason: null } });
    await cancelReservation({ id: r.id }, "test", d(100));
    await expect(checkIn(r.id, "test", d(140))).rejects.toMatchObject({ code: "BAD_TRANSITION" });
  });
  it("a room with an upcoming stay cannot be taken out of service", async () => {
    const h = await hotel(1);
    await stay(h.typeId, 150, 152);
    await expect(setOutOfService(h.rooms[0], true, "Repaint", "test", T)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(setOutOfService(h.rooms[0], true, "x", "test", T)).rejects.toMatchObject({ code: "INVALID" });
    await setOutOfService(h.rooms[0], true, "Repaint", "test", d(160)); // after the stay is over
    expect((await db.room.findUniqueOrThrow({ where: { id: h.rooms[0] } })).oosReason).toBe("Repaint");
  });
});

describe("rates and calendar", () => {
  it("new rates apply to future bookings only; duplicate room codes are refused", async () => {
    const h = await hotel(1, 2, 10000);
    const old = await stay(h.typeId, 170, 171);
    await updateRoomType(h.typeId, { nightlyCents: 12000, active: true }, "test");
    const fresh = await stay(h.typeId, 172, 173);
    expect([old.accommodationCents, fresh.accommodationCents]).toEqual([10000, 12000]);
    const code = (await db.room.findUniqueOrThrow({ where: { id: h.rooms[0] } })).code;
    await expect(createRoom(h.typeId, code, "test")).rejects.toBeInstanceOf(StayError);
  });
  it("the calendar shows reserved, in-house and blackout nights", async () => {
    const h = await hotel(1);
    const a = await stay(h.typeId, 180, 182);
    await checkIn(a.id, "test", d(180));
    await stay(h.typeId, 182, 183);
    const b = await addBlackout(d(184), d(184), "Test one-night closure", "test", T);
    const { days, rows } = await roomTimeline(d(180), 6);
    const row = rows.find((r) => r.room.id === h.rooms[0])!;
    expect(Object.fromEntries(days.map((day, i) => [day, row.cells[i].cell]))).toEqual({ [d(180)]: "I", [d(181)]: "I", [d(182)]: "R", [d(183)]: ".", [d(184)]: "B", [d(185)]: "." });
    await removeBlackout(b.id, "test");
  });
});
