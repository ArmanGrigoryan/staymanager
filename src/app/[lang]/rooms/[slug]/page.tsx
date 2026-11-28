import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { BookForm } from "./BookForm";
import { db } from "@/lib/db";
import { addDays } from "@/lib/rules";
import { StayError, getSettings, searchRooms, todayStr } from "@/lib/stay";
import { alternates, formatPrice, pick, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/rooms/[slug]">): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!hasLocale(lang)) return {};
  const t = await db.roomType.findFirst({ where: { slug, active: true } });
  if (!t) return {};
  return { title: pick(t, "name", lang), description: pick(t, "desc", lang), alternates: alternates(lang, `/rooms/${slug}`) };
}

export default async function RoomPage({ params, searchParams }: PageProps<"/[lang]/rooms/[slug]">) {
  const { lang, slug } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const type = await db.roomType.findFirst({ where: { slug, active: true } });
  if (!type) notFound();
  const d = await getDictionary(lang);
  const t = d.room;
  const today = todayStr();
  const s = await getSettings();
  const checkIn = typeof sp.in === "string" ? sp.in : "";
  const checkOut = typeof sp.out === "string" ? sp.out : "";
  const guests = Math.min(8, Math.max(1, Number(typeof sp.guests === "string" ? sp.guests : 2) || 2));
  let quote: Awaited<ReturnType<typeof searchRooms>>[number] | null = null;
  let error: string | null = null;
  if (checkIn && checkOut) {
    try {
      quote = (await searchRooms({ checkIn, checkOut, guests })).find((r) => r.type.id === type.id) ?? null;
      if (!quote) error = d.search.errors.BAD_GUESTS;
    } catch (e) {
      if (!(e instanceof StayError)) throw e;
      error = (d.search.errors as Record<string, string>)[e.code]?.replace("{max}", String(s.maxNights)) ?? d.search.errors.BAD_DATE;
    }
  }
  const money = (c: number) => formatPrice(c, lang);
  const ld = { "@context": "https://schema.org", "@type": "HotelRoom", name: pick(type, "name", lang), description: pick(type, "desc", lang), occupancy: { "@type": "QuantitativeValue", maxValue: type.capacity }, url: `${siteUrl}/${lang}/rooms/${slug}` };
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <p><Link className="underline" href={`/${lang}/rooms`}>← {t.back}</Link></p>
      <h1 className="mt-4 text-4xl font-bold">{pick(type, "name", lang)}</h1>
      <p className="mt-2 text-lg">{pick(type, "desc", lang)}</p>
      <p className="mt-2 font-semibold">{d.search.perNight.replace("{price}", money(type.nightlyCents))} · {t.capacity.replace("{n}", String(type.capacity))}</p>
      <h2 className="mt-6 text-xl font-bold">{t.amenities}</h2>
      <ul className="mt-2 flex flex-wrap gap-2">{type.amenities.map((a) => <li key={a} className="rounded border border-line bg-white px-3 py-1 text-sm">{(d.amenity as Record<string, string>)[a] ?? a}</li>)}</ul>

      <h2 className="mt-8 text-xl font-bold">{t.bookTitle}</h2>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="in">{d.search.checkIn}</label><input id="in" name="in" type="date" min={today} defaultValue={checkIn} className="field" required /></div>
        <div><label className="label" htmlFor="out">{d.search.checkOut}</label><input id="out" name="out" type="date" min={addDays(today, 1)} defaultValue={checkOut} className="field" required /></div>
        <div><label className="label" htmlFor="guests">{d.search.guests}</label><input id="guests" name="guests" type="number" min={1} max={Math.min(8, type.capacity)} defaultValue={Math.min(guests, type.capacity)} className="field w-24" required /></div>
        <button className="btn btn-ghost" data-testid="update">{t.update}</button>
      </form>
      {error && <p className="err mt-3" role="alert" data-testid="room-error">{error}</p>}
      {!quote && !error && <p className="mt-3 text-muted">{t.chooseDates}</p>}
      {quote && (
        <>
          <div className="card mt-4" data-testid="quote">
            <h3 className="font-bold">{t.stay}: {checkIn} → {checkOut}</h3>
            <ul className="mt-2 text-sm">
              {quote.price.nights.map((n) => <li key={n.date} className="flex justify-between"><span>{n.date}{n.weekend ? ` · ${t.weekend}` : ""}</span><span>{money(n.cents)}</span></li>)}
            </ul>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
              <dt>{t.accommodation} ({t.nights.toLowerCase()}: {quote.nights})</dt><dd data-testid="q-accommodation">{money(quote.price.accommodationCents)}</dd>
              <dt>{t.tax}</dt><dd data-testid="q-tax">{money(quote.price.taxCents)}</dd>
              <dt className="font-bold">{t.total}</dt><dd className="font-bold" data-testid="q-total">{money(quote.price.totalCents)}</dd>
            </dl>
            <p className="mt-2 text-sm text-muted">{t.payNote}</p>
            <p className="text-sm text-muted">{t.cancelNote.replace("{days}", String(s.cancelFreeDays))}</p>
          </div>
          {quote.free > 0 && !quote.blackedOut ? (
            <div className="mt-4"><BookForm lang={lang} roomTypeId={type.id} d={t as never} checkIn={checkIn} checkOut={checkOut} guests={guests} /></div>
          ) : (
            <p className="err mt-4" role="alert" data-testid="room-full">{quote.blackedOut ? d.search.blackout : t.full}</p>
          )}
        </>
      )}
    </div>
  );
}
