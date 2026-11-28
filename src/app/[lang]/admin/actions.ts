"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser, type Role } from "@/lib/session";
import { AMENITIES } from "@/lib/rules";
import { StayError, addBlackout, advanceHousekeeping, book, cancelReservation, checkIn, checkOut, createRoom, createRoomType, removeBlackout, setOutOfService, updateRoomType } from "@/lib/stay";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => Number(fd.get(k));
const cents = (fd: FormData, k: string) => Math.round(Number(fd.get(k)) * 100);

/** Runs a service call; a StayError becomes a code in the URL so the page shows a translated message. */
async function run<T>(lang: string, path: string, roles: Role[] | undefined, fn: (actor: string) => Promise<T>, qs?: (r: T) => string) {
  const user = await requireUser(lang, roles);
  let result: T;
  try {
    result = await fn(user.email);
  } catch (e) {
    if (e instanceof StayError) redirect(`/${lang}/admin${path}?err=${e.code}${e.detail ? `&sku=${encodeURIComponent(e.detail)}` : ""}`);
    throw e;
  }
  revalidatePath(`/${lang}`, "layout");
  redirect(`/${lang}/admin${path}?ok=1${qs ? `&${qs(result)}` : ""}`);
}

export async function staffBookAction(lang: string, fd: FormData) {
  await run(lang, "/reservations", undefined, (a) => book({ guestName: str(fd, "name"), guestEmail: str(fd, "email"), roomId: str(fd, "room"), checkIn: str(fd, "in"), checkOut: str(fd, "out"), guests: num(fd, "guests"), locale: lang === "nl" || lang === "fr" ? lang : "en" }, a));
}

export async function checkInAction(lang: string, id: string) {
  await run(lang, "/reservations", undefined, (a) => checkIn(id, a));
}

export async function checkOutAction(lang: string, id: string) {
  await run(lang, "/reservations", undefined, (a) => checkOut(id, a));
}

export async function cancelAction(lang: string, id: string) {
  await run(lang, "/reservations", undefined, (a) => cancelReservation({ id }, a), (r) => `cancelled=${r.feeCents}`);
}

export async function advanceAction(lang: string, roomId: string) {
  await run(lang, "/rooms", undefined, (a) => advanceHousekeeping(roomId, a));
}

export async function serviceAction(lang: string, roomId: string, outOfService: boolean, fd: FormData) {
  await run(lang, "/rooms", undefined, (a) => setOutOfService(roomId, outOfService, str(fd, "reason"), a));
}

// ---- Owner only ----

export async function updateTypeAction(lang: string, id: string, fd: FormData) {
  await run(lang, "/rooms", ["OWNER"], (a) => updateRoomType(id, { nightlyCents: cents(fd, "nightly"), active: fd.get("active") === "on" }, a));
}

export async function createRoomAction(lang: string, typeId: string, fd: FormData) {
  await run(lang, "/rooms", ["OWNER"], (a) => createRoom(typeId, str(fd, "code"), a));
}

export async function createTypeAction(lang: string, fd: FormData) {
  const picked = fd.getAll("amenity").map(String).filter((x): x is (typeof AMENITIES)[number] => (AMENITIES as readonly string[]).includes(x));
  await run(lang, "/rooms", ["OWNER"], (a) => createRoomType({ name: str(fd, "name"), capacity: num(fd, "capacity"), nightlyCents: cents(fd, "nightly"), amenities: picked }, a));
}

export async function addBlackoutAction(lang: string, fd: FormData) {
  await run(lang, "/rooms", ["OWNER"], (a) => addBlackout(str(fd, "from"), str(fd, "to"), str(fd, "reason"), a));
}

export async function removeBlackoutAction(lang: string, id: string) {
  await run(lang, "/rooms", ["OWNER"], (a) => removeBlackout(id, a));
}
