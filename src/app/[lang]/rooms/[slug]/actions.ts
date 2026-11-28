"use server";

import { redirect } from "next/navigation";
import { StayError, book } from "@/lib/stay";

export type BookState = { error?: string } | null;

export async function submitBooking(lang: string, roomTypeId: string, _prev: BookState, fd: FormData): Promise<BookState> {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const l = lang === "nl" || lang === "fr" ? lang : "en";
  let token: string;
  try {
    const r = await book({ guestName: s("name"), guestEmail: s("email"), guestPhone: s("phone") || undefined, roomTypeId, checkIn: s("in"), checkOut: s("out"), guests: Number(s("guests")), locale: l });
    token = r.token;
  } catch (e) {
    if (e instanceof StayError) return { error: e.code };
    throw e;
  }
  redirect(`/${l}/booking/${token}?new=1`);
}
