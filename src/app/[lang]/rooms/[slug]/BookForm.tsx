"use client";

import { useActionState } from "react";
import { submitBooking, type BookState } from "./actions";

type Dict = Record<string, string> & { errors: Record<string, string> };

export function BookForm({ lang, roomTypeId, d, checkIn, checkOut, guests }: { lang: string; roomTypeId: string; d: Dict; checkIn: string; checkOut: string; guests: number }) {
  const [state, action, pending] = useActionState<BookState, FormData>(submitBooking.bind(null, lang, roomTypeId), null);
  const msg = state?.error ? (d.errors[state.error] ?? d.errors.generic) : null;
  return (
    <form action={action} className="card grid gap-4 md:grid-cols-2">
      <input type="hidden" name="in" value={checkIn} />
      <input type="hidden" name="out" value={checkOut} />
      <input type="hidden" name="guests" value={guests} />
      <div><label className="label" htmlFor="name">{d.name}</label><input id="name" name="name" autoComplete="name" className="field" required minLength={2} maxLength={80} /></div>
      <div><label className="label" htmlFor="email">{d.email}</label><input id="email" name="email" type="email" autoComplete="email" className="field" required maxLength={120} /></div>
      <div><label className="label" htmlFor="phone">{d.phone}</label><input id="phone" name="phone" type="tel" autoComplete="tel" className="field" maxLength={30} /></div>
      {msg && <p className="err md:col-span-2" role="alert" data-testid="book-error">{msg}</p>}
      <button className="btn w-fit md:col-span-2" disabled={pending} data-testid="book-submit">{pending ? d.submitting : d.submit}</button>
    </form>
  );
}
