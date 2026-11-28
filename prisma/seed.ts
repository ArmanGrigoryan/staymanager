import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { addDays, nightsBetween, stayPrice } from "../src/lib/rules";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL }) });

const types = [
  { slug: "standard-double", sortOrder: 1, capacity: 2, nightly: 8500, amenities: ["wifi", "breakfast", "tv", "desk"], nameEn: "Standard double room", nameNl: "Standaard tweepersoonskamer", nameFr: "Chambre double standard", descEn: "A bright double room with a comfortable bed and a work desk.", descNl: "Een lichte tweepersoonskamer met comfortabel bed en bureau.", descFr: "Une chambre double lumineuse avec lit confortable et bureau." },
  { slug: "family-room", sortOrder: 2, capacity: 4, nightly: 12500, amenities: ["wifi", "breakfast", "tv", "kettle", "bathtub"], nameEn: "Family room", nameNl: "Familiekamer", nameFr: "Chambre familiale", descEn: "Two rooms in one: a double bed plus bunk beds, with a bath.", descNl: "Twee kamers in één: een tweepersoonsbed en stapelbedden, met bad.", descFr: "Deux pièces en une : un lit double et des lits superposés, avec baignoire." },
  { slug: "attic-suite", sortOrder: 3, capacity: 2, nightly: 16500, amenities: ["wifi", "breakfast", "tv", "balcony", "ac", "kettle"], nameEn: "Attic suite", nameNl: "Zoldersuite", nameFr: "Suite sous les toits", descEn: "A quiet top-floor suite with a balcony over the garden.", descNl: "Een rustige suite op de bovenverdieping met balkon over de tuin.", descFr: "Une suite calme au dernier étage avec balcon sur le jardin." },
];

async function main() {
  await db.activityLog.deleteMany();
  await db.reservation.deleteMany();
  await db.blackout.deleteMany();
  await db.guest.deleteMany();
  await db.room.deleteMany();
  await db.roomType.deleteMany();
  await db.setting.deleteMany();
  await db.user.deleteMany();

  const hash = await bcrypt.hash("demo1234", 10);
  await db.user.create({ data: { email: "owner@staymanager.demo", name: "Demo Owner", passwordHash: hash, role: "OWNER" } });
  await db.user.create({ data: { email: "desk@staymanager.demo", name: "Demo Front Desk", passwordHash: hash, role: "STAFF" } });
  const settings = await db.setting.create({ data: { id: 1 } });

  const t: Record<string, { id: string; nightly: number }> = {};
  for (const x of types) t[x.slug] = { id: (await db.roomType.create({ data: { slug: x.slug, nameEn: x.nameEn, nameNl: x.nameNl, nameFr: x.nameFr, descEn: x.descEn, descNl: x.descNl, descFr: x.descFr, capacity: x.capacity, nightlyCents: x.nightly, amenities: x.amenities, sortOrder: x.sortOrder } })).id, nightly: x.nightly };

  const roomSpecs: [string, string, "DIRTY" | "CLEANING" | "INSPECTED" | "READY", boolean, string | null][] = [
    ["101", "standard-double", "READY", false, null],
    ["102", "standard-double", "DIRTY", false, null],
    ["103", "standard-double", "CLEANING", false, null],
    ["201", "family-room", "READY", false, null],
    ["202", "family-room", "INSPECTED", false, null],
    ["301", "attic-suite", "READY", true, "Leaking roof window, repair booked"],
  ];
  const room: Record<string, { id: string; type: string }> = {};
  for (const [code, slug, hk, oos, why] of roomSpecs) room[code] = { id: (await db.room.create({ data: { code, typeId: t[slug].id, housekeeping: hk, outOfService: oos, oosReason: why } })).id, type: slug };

  const people = ["Pieter Janssens", "Amina Bouzid", "Wim De Smet", "Lies Maes", "Noor Hendrickx", "Jonas Willems"];
  const guests = [];
  for (const [i, n] of people.entries()) guests.push(await db.guest.create({ data: { name: n, email: `demo.guest${i + 1}@example.com` } }));

  const today = new Date().toISOString().slice(0, 10);
  const d = (n: number) => addDays(today, n);
  const dt = (s: string) => new Date(`${s}T00:00:00.000Z`);
  type Spec = { code: string; from: number; to: number; who: number; status: "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED"; guests?: number };
  const specs: Spec[] = [
    { code: "101", from: -2, to: 0, who: 0, status: "CHECKED_IN" }, // leaves today
    { code: "101", from: 0, to: 2, who: 4, status: "CONFIRMED" }, // arrives today after the departure (same-day turnover)
    { code: "102", from: -4, to: -1, who: 1, status: "CHECKED_OUT" },
    { code: "102", from: 3, to: 5, who: 5, status: "CONFIRMED" },
    { code: "103", from: -3, to: -1, who: 2, status: "CHECKED_OUT" },
    { code: "103", from: 1, to: 3, who: 3, status: "CONFIRMED" },
    { code: "201", from: -1, to: 2, who: 3, status: "CHECKED_IN", guests: 4 },
    { code: "201", from: 10, to: 12, who: 0, status: "CANCELLED", guests: 3 },
    { code: "202", from: 0, to: 2, who: 1, status: "CONFIRMED", guests: 3 }, // arrives today, room inspected but not ready yet
    { code: "202", from: 5, to: 8, who: 2, status: "CONFIRMED", guests: 4 },
  ];
  for (const s of specs) {
    const r = room[s.code];
    const nights = nightsBetween(d(s.from), d(s.to));
    const g = s.guests ?? 2;
    const p = stayPrice({ checkIn: d(s.from), nights, nightlyCents: t[r.type].nightly, weekendPct: settings.weekendPct, taxCents: settings.taxCents, guests: g });
    await db.reservation.create({
      data: {
        token: randomBytes(18).toString("base64url"), roomId: r.id, guestId: guests[s.who].id, checkIn: dt(d(s.from)), checkOut: dt(d(s.to)), guests: g, nights,
        accommodationCents: p.accommodationCents, taxCents: p.taxCents, totalCents: p.totalCents, firstNightCents: p.nights[0].cents, status: s.status,
        checkedInAt: s.status === "CHECKED_IN" || s.status === "CHECKED_OUT" ? dt(d(s.from)) : null, checkedOutAt: s.status === "CHECKED_OUT" ? dt(d(s.to)) : null,
      },
    });
  }
  await db.blackout.create({ data: { fromDate: dt(d(60)), toDate: dt(d(66)), reason: "Annual closure for renovation" } });
  console.log(`Seeded: ${types.length} room types, ${roomSpecs.length} rooms, ${guests.length} guests, ${specs.length} reservations, 1 blackout. Logins: owner@staymanager.demo / desk@staymanager.demo, password demo1234 (today ${today})`);
}

main().finally(() => db.$disconnect());
