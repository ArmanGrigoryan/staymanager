import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { AMENITIES, addDays, cancellationFee, checkMove, checkStay, dayList, hitsBlackout, isDate, nextHousekeeping, nightsBetween, roomCheckInStatus, slugify, stayPrice, type ResStatus } from "@/lib/rules";

export class StayError extends Error {
  constructor(
    public code: "INVALID" | "NOT_FOUND" | "BAD_DATE" | "ORDER" | "PAST" | "BAD_GUESTS" | "TOO_LONG" | "TOO_FAR" | "BLACKOUT" | "UNAVAILABLE" | "CAPACITY" | "OUT_OF_SERVICE" | "NOT_READY" | "BAD_STATE" | "BAD_TRANSITION" | "TOO_EARLY" | "TOO_LATE" | "CONFLICT" | "DUPLICATE",
    public detail?: string,
  ) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;
const ACTIVE = ["CONFIRMED", "CHECKED_IN"] as const;
export const todayStr = () => new Date().toISOString().slice(0, 10);
const dayDate = (d: string) => new Date(`${d}T00:00:00.000Z`);
const ds = (d: Date) => d.toISOString().slice(0, 10);

/** Interactive transaction with a generous timeout: bookings queue behind one advisory lock. */
const inTx = <T>(fn: (tx: Tx) => Promise<T>) => db.$transaction(fn, { maxWait: 15_000, timeout: 30_000 });
const lockHotel = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hotel'))`;
const log = (tx: Tx, actor: string, action: string, entity: string, entityId?: string, detail?: string) => tx.activityLog.create({ data: { actor, action, entity, entityId, detail } });

/** The database refuses overlapping active stays with an exclusion constraint; this recognises that error. */
export function isOverlapError(e: unknown) {
  const x = e as { message?: string; meta?: unknown; cause?: { message?: string } };
  return /no_overlap|23P01|exclusion/i.test(`${x?.message ?? ""} ${JSON.stringify(x?.meta ?? {})} ${x?.cause?.message ?? ""}`);
}

export async function getSettings() {
  return (await db.setting.findUnique({ where: { id: 1 } })) ?? { id: 1, weekendPct: 15, taxCents: 250, cancelFreeDays: 3, maxNights: 14 };
}

async function blackoutRanges(tx: Pick<Tx, "blackout">) {
  return (await tx.blackout.findMany()).map((b) => ({ from: ds(b.fromDate), to: ds(b.toDate) }));
}

/** Rooms of a type that are in service and have no active stay overlapping [checkIn, checkOut). */
async function freeRooms(tx: Tx, typeId: string, checkIn: string, checkOut: string) {
  const rooms = await tx.room.findMany({ where: { typeId, outOfService: false }, orderBy: { code: "asc" } });
  const busy = await tx.reservation.findMany({ where: { roomId: { in: rooms.map((r) => r.id) }, status: { in: [...ACTIVE] }, checkIn: { lt: dayDate(checkOut) }, checkOut: { gt: dayDate(checkIn) } }, select: { roomId: true } });
  const taken = new Set(busy.map((b) => b.roomId));
  return rooms.filter((r) => !taken.has(r.id));
}

function rangeError(c: ReturnType<typeof checkStay>): StayError | null {
  return c === "OK" ? null : new StayError(c);
}

/** Availability search: for each room type that fits the party, how many rooms are free and what the stay costs. */
export async function searchRooms(i: { checkIn: string; checkOut: string; guests: number }, today = todayStr()) {
  const s = await getSettings();
  const err = rangeError(checkStay(i.checkIn, i.checkOut, i.guests, today, s.maxNights));
  if (err) throw err;
  const nights = nightsBetween(i.checkIn, i.checkOut);
  const blackedOut = hitsBlackout(i.checkIn, i.checkOut, await blackoutRanges(db));
  const types = await db.roomType.findMany({ where: { active: true, capacity: { gte: i.guests } }, orderBy: { sortOrder: "asc" } });
  const out = [];
  for (const t of types) {
    const free = blackedOut ? 0 : (await freeRooms(db as unknown as Tx, t.id, i.checkIn, i.checkOut)).length;
    out.push({ type: t, free, nights, blackedOut, price: stayPrice({ checkIn: i.checkIn, nights, nightlyCents: t.nightlyCents, weekendPct: s.weekendPct, taxCents: s.taxCents, guests: i.guests }) });
  }
  return out;
}

export const bookInput = z.object({
  guestName: z.string().trim().min(2).max(80),
  guestEmail: z.string().trim().email().max(120),
  guestPhone: z.string().trim().max(30).optional(),
  roomTypeId: z.string().optional(),
  roomId: z.string().optional(),
  checkIn: z.string(),
  checkOut: z.string(),
  guests: z.number().int(),
  locale: z.enum(["en", "nl", "fr"]).default("en"),
});

/**
 * Books a stay. A guest picks a room type and gets the first free room; staff may pick a specific room.
 * Out-of-service rooms, blackout nights and over-capacity parties are refused. The price is always recomputed here.
 * Overlaps are refused twice: by this check (under a lock) and by the database exclusion constraint.
 */
export async function book(raw: unknown, actor = "guest", today = todayStr()) {
  const p = bookInput.safeParse(raw);
  if (!p.success) throw new StayError("INVALID");
  const i = p.data;
  if (!i.roomTypeId && !i.roomId) throw new StayError("INVALID");
  const s = await getSettings();
  const err = rangeError(checkStay(i.checkIn, i.checkOut, i.guests, today, s.maxNights));
  if (err) throw err;
  const nights = nightsBetween(i.checkIn, i.checkOut);
  const token = randomBytes(18).toString("base64url");
  try {
    return await inTx(async (tx) => {
      await lockHotel(tx);
      let typeId = i.roomTypeId;
      if (i.roomId) {
        const room = await tx.room.findUnique({ where: { id: i.roomId } });
        if (!room) throw new StayError("NOT_FOUND");
        typeId = room.typeId;
      }
      const type = await tx.roomType.findUnique({ where: { id: typeId! } });
      if (!type || !type.active) throw new StayError("NOT_FOUND");
      if (type.capacity < i.guests) throw new StayError("CAPACITY");
      if (hitsBlackout(i.checkIn, i.checkOut, await blackoutRanges(tx))) throw new StayError("BLACKOUT");
      let roomId: string;
      if (i.roomId) {
        const room = await tx.room.findUniqueOrThrow({ where: { id: i.roomId } });
        if (room.outOfService) throw new StayError("OUT_OF_SERVICE", room.code);
        if (!(await freeRooms(tx, type.id, i.checkIn, i.checkOut)).some((r) => r.id === room.id)) throw new StayError("UNAVAILABLE");
        roomId = room.id;
      } else {
        const free = await freeRooms(tx, type.id, i.checkIn, i.checkOut);
        if (free.length === 0) throw new StayError("UNAVAILABLE");
        roomId = free[0].id;
      }
      const price = stayPrice({ checkIn: i.checkIn, nights, nightlyCents: type.nightlyCents, weekendPct: s.weekendPct, taxCents: s.taxCents, guests: i.guests });
      const guest = await tx.guest.upsert({ where: { email: i.guestEmail.toLowerCase() }, update: { name: i.guestName, phone: i.guestPhone }, create: { name: i.guestName, email: i.guestEmail.toLowerCase(), phone: i.guestPhone } });
      const r = await tx.reservation.create({
        data: { token, roomId, guestId: guest.id, checkIn: dayDate(i.checkIn), checkOut: dayDate(i.checkOut), guests: i.guests, nights, accommodationCents: price.accommodationCents, taxCents: price.taxCents, totalCents: price.totalCents, firstNightCents: price.nights[0].cents, locale: i.locale },
      });
      await log(tx, actor, "reservation.created", "Reservation", r.id, `#${r.resNo} ${i.checkIn}..${i.checkOut}`);
      return r;
    });
  } catch (e) {
    if (isOverlapError(e)) throw new StayError("CONFLICT");
    throw e;
  }
}

async function load(ref: { id?: string; token?: string }) {
  const r = await db.reservation.findUnique({ where: ref.id ? { id: ref.id } : { token: ref.token! }, include: { room: true } });
  if (!r) throw new StayError("NOT_FOUND");
  return r;
}

/** Cancels a confirmed reservation: free up to `cancelFreeDays` before check-in, otherwise the first night is charged. */
export async function cancelReservation(ref: { id?: string; token?: string }, actor: string, today = todayStr()) {
  const r = await load(ref);
  const s = await getSettings();
  if (checkMove(r.status as ResStatus, "CANCELLED", ds(r.checkIn), ds(r.checkOut), today) !== "OK") throw new StayError("BAD_STATE");
  const fee = cancellationFee(r.firstNightCents, ds(r.checkIn), today, s.cancelFreeDays);
  await inTx(async (tx) => {
    const res = await tx.reservation.updateMany({ where: { id: r.id, status: "CONFIRMED" }, data: { status: "CANCELLED", cancelFeeCents: fee } });
    if (res.count === 0) throw new StayError("BAD_STATE");
    await log(tx, actor, "reservation.cancelled", "Reservation", r.id, `#${r.resNo} fee ${fee}`);
  });
  return { feeCents: fee };
}

/** Checks the guest in: from the arrival date, and only into a room that is in service and ready (cleaned and inspected). */
export async function checkIn(id: string, actor: string, today = todayStr()) {
  const r = await load({ id });
  const c = checkMove(r.status as ResStatus, "CHECKED_IN", ds(r.checkIn), ds(r.checkOut), today);
  if (c !== "OK") throw new StayError(c);
  const room = roomCheckInStatus(r.room.housekeeping, r.room.outOfService);
  if (room !== "OK") throw new StayError(room, r.room.code);
  await inTx(async (tx) => {
    const res = await tx.reservation.updateMany({ where: { id, status: "CONFIRMED" }, data: { status: "CHECKED_IN", checkedInAt: new Date() } });
    if (res.count === 0) throw new StayError("BAD_STATE");
    await log(tx, actor, "reservation.checked_in", "Reservation", id, `#${r.resNo} room ${r.room.code}`);
  });
}

/** Checks the guest out. The room becomes dirty and cannot receive the next guest until housekeeping has made it ready. */
export async function checkOut(id: string, actor: string, today = todayStr()) {
  const r = await load({ id });
  const c = checkMove(r.status as ResStatus, "CHECKED_OUT", ds(r.checkIn), ds(r.checkOut), today);
  if (c !== "OK") throw new StayError(c);
  await inTx(async (tx) => {
    const res = await tx.reservation.updateMany({ where: { id, status: "CHECKED_IN" }, data: { status: "CHECKED_OUT", checkedOutAt: new Date() } });
    if (res.count === 0) throw new StayError("BAD_STATE");
    await tx.room.update({ where: { id: r.roomId }, data: { housekeeping: "DIRTY" } });
    await log(tx, actor, "reservation.checked_out", "Reservation", id, `#${r.resNo} room ${r.room.code}`);
  });
}

/** Housekeeping moves one step: dirty -> cleaning -> inspected -> ready. */
export async function advanceHousekeeping(roomId: string, actor: string) {
  const room = await db.room.findUnique({ where: { id: roomId } });
  if (!room) throw new StayError("NOT_FOUND");
  const next = nextHousekeeping(room.housekeeping);
  if (!next) throw new StayError("BAD_STATE");
  await inTx(async (tx) => {
    const res = await tx.room.updateMany({ where: { id: roomId, housekeeping: room.housekeeping }, data: { housekeeping: next } });
    if (res.count === 0) throw new StayError("BAD_STATE");
    await log(tx, actor, "housekeeping.advanced", "Room", roomId, `${room.code} ${room.housekeeping} -> ${next}`);
  });
  return next;
}

/** Takes a room out of service (maintenance) or puts it back. Refused while the room has stays that have not ended yet. */
export async function setOutOfService(roomId: string, outOfService: boolean, reason: string, actor: string, today = todayStr()) {
  const why = reason.trim();
  if (outOfService && (why.length < 3 || why.length > 120)) throw new StayError("INVALID");
  await inTx(async (tx) => {
    await lockHotel(tx);
    const room = await tx.room.findUnique({ where: { id: roomId } });
    if (!room) throw new StayError("NOT_FOUND");
    if (outOfService) {
      const upcoming = await tx.reservation.count({ where: { roomId, status: { in: [...ACTIVE] }, checkOut: { gt: dayDate(today) } } });
      if (upcoming > 0) throw new StayError("CONFLICT", room.code);
    }
    await tx.room.update({ where: { id: roomId }, data: { outOfService, oosReason: outOfService ? why : null } });
    await log(tx, actor, outOfService ? "room.out_of_service" : "room.back_in_service", "Room", roomId, `${room.code} ${why}`.trim());
  });
}

// ---- Rooms, room types, blackouts (owner) ----

export async function createRoom(typeId: string, code: string, actor: string) {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,7}$/.test(c)) throw new StayError("INVALID");
  if (!(await db.roomType.findUnique({ where: { id: typeId } }))) throw new StayError("NOT_FOUND");
  if (await db.room.findUnique({ where: { code: c } })) throw new StayError("DUPLICATE", c);
  return db.$transaction(async (tx) => {
    const room = await tx.room.create({ data: { code: c, typeId } });
    await log(tx, actor, "room.created", "Room", room.id, c);
    return room;
  });
}

export const roomTypeInput = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(400).default(""),
  capacity: z.number().int().min(1).max(8),
  nightlyCents: z.number().int().min(0).max(1_000_000),
  amenities: z.array(z.enum(AMENITIES)).default([]),
});

export async function createRoomType(raw: unknown, actor: string) {
  const p = roomTypeInput.safeParse(raw);
  if (!p.success) throw new StayError("INVALID");
  const i = p.data;
  const base = slugify(i.name) || "room";
  const slug = (await db.roomType.findUnique({ where: { slug: base } })) ? `${base}-${randomBytes(2).toString("hex")}` : base;
  const desc = i.description || i.name;
  return db.$transaction(async (tx) => {
    const t = await tx.roomType.create({ data: { slug, nameEn: i.name, nameNl: i.name, nameFr: i.name, descEn: desc, descNl: desc, descFr: desc, capacity: i.capacity, nightlyCents: i.nightlyCents, amenities: i.amenities, sortOrder: 99 } });
    await log(tx, actor, "roomtype.created", "RoomType", t.id, i.name);
    return t;
  });
}

/** New rates apply to future reservations only: existing ones keep their price. */
export async function updateRoomType(id: string, raw: unknown, actor: string) {
  const p = z.object({ nightlyCents: z.number().int().min(0).max(1_000_000), active: z.boolean() }).safeParse(raw);
  if (!p.success) throw new StayError("INVALID");
  const t = await db.roomType.findUnique({ where: { id } });
  if (!t) throw new StayError("NOT_FOUND");
  await db.$transaction([db.roomType.update({ where: { id }, data: p.data }), db.activityLog.create({ data: { actor, action: "roomtype.updated", entity: "RoomType", entityId: id, detail: `nightly ${p.data.nightlyCents}` } })]);
}

/** A blackout closes the hotel for new bookings on those nights. Refused if an active stay already has a night inside it. */
export async function addBlackout(from: string, to: string, reason: string, actor: string, today = todayStr()) {
  const why = reason.trim();
  if (!isDate(from) || !isDate(to) || to < from || to < today || why.length < 3 || why.length > 120) throw new StayError("INVALID");
  return inTx(async (tx) => {
    await lockHotel(tx);
    const clash = await tx.reservation.count({ where: { status: { in: [...ACTIVE] }, checkIn: { lt: dayDate(addDays(to, 1)) }, checkOut: { gt: dayDate(from) } } });
    if (clash > 0) throw new StayError("CONFLICT");
    const b = await tx.blackout.create({ data: { fromDate: dayDate(from), toDate: dayDate(to), reason: why } });
    await log(tx, actor, "blackout.added", "Blackout", b.id, `${from}..${to} ${why}`);
    return b;
  });
}

export async function removeBlackout(id: string, actor: string) {
  const b = await db.blackout.findUnique({ where: { id } });
  if (!b) throw new StayError("NOT_FOUND");
  await db.$transaction([db.blackout.delete({ where: { id } }), db.activityLog.create({ data: { actor, action: "blackout.removed", entity: "Blackout", entityId: id } })]);
}

export type Cell = "." | "R" | "I" | "B";
/** Occupancy calendar: one row per room, one cell per night (R reserved, I in house, B blackout). */
export async function roomTimeline(from: string, n: number) {
  const to = addDays(from, n);
  const [rooms, res, blackouts] = await Promise.all([
    db.room.findMany({ include: { type: { select: { nameEn: true } } }, orderBy: { code: "asc" } }),
    db.reservation.findMany({ where: { status: { in: [...ACTIVE] }, checkIn: { lt: dayDate(to) }, checkOut: { gt: dayDate(from) } }, select: { roomId: true, checkIn: true, checkOut: true, status: true, resNo: true } }),
    blackoutRanges(db),
  ]);
  const days = dayList(from, n);
  return {
    days,
    rows: rooms.map((room) => ({
      room,
      cells: days.map((d): { cell: Cell; resNo?: number } => {
        const r = res.find((x) => x.roomId === room.id && ds(x.checkIn) <= d && d < ds(x.checkOut));
        if (r) return { cell: r.status === "CHECKED_IN" ? "I" : "R", resNo: r.resNo };
        if (blackouts.some((b) => b.from <= d && d <= b.to)) return { cell: "B" };
        return { cell: "." };
      }),
    })),
  };
}
