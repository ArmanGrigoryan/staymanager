import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { db } from "@/lib/db";
import { addDays } from "@/lib/rules";
import { StayError, getSettings, searchRooms, todayStr } from "@/lib/stay";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/rooms">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.roomsTitle, description: d.meta.roomsDesc, alternates: alternates(lang, "/rooms") };
}

export default async function Rooms({ params, searchParams }: PageProps<"/[lang]/rooms">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.search;
  const today = todayStr();
  const checkIn = typeof sp.in === "string" ? sp.in : "";
  const checkOut = typeof sp.out === "string" ? sp.out : "";
  const guests = Math.min(8, Math.max(1, Number(typeof sp.guests === "string" ? sp.guests : 2) || 2));
  const s = await getSettings();
  let results: Awaited<ReturnType<typeof searchRooms>> | null = null;
  let error: string | null = null;
  if (checkIn && checkOut) {
    try {
      results = await searchRooms({ checkIn, checkOut, guests });
    } catch (e) {
      if (!(e instanceof StayError)) throw e;
      error = (t.errors as Record<string, string>)[e.code]?.replace("{max}", String(s.maxNights)) ?? t.errors.BAD_DATE;
    }
  }
  const all = results ? [] : await db.roomType.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } });
  const qs = (slug: string) => `/${lang}/rooms/${slug}?in=${checkIn}&out=${checkOut}&guests=${guests}`;
  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <h1 className="text-4xl font-bold">{t.title}</h1>
      <form method="get" className="mt-6 flex flex-wrap items-end gap-3" role="search">
        <div><label className="label" htmlFor="in">{t.checkIn}</label><input id="in" name="in" type="date" min={today} defaultValue={checkIn} className="field" required /></div>
        <div><label className="label" htmlFor="out">{t.checkOut}</label><input id="out" name="out" type="date" min={addDays(today, 1)} defaultValue={checkOut} className="field" required /></div>
        <div><label className="label" htmlFor="guests">{t.guests}</label><input id="guests" name="guests" type="number" min={1} max={8} defaultValue={guests} className="field w-24" required /></div>
        <button className="btn">{t.go}</button>
      </form>
      {error && <p className="err mt-4" role="alert" data-testid="search-error">{error}</p>}
      {!results && !error && <p className="mt-4 text-muted">{t.hint}</p>}
      {results && (
        <>
          <p className="mt-4 text-muted" role="status">{t.results.replace("{n}", String(results[0]?.nights ?? 0))}</p>
          {results.length === 0 ? <p className="mt-4">{t.none}</p> : (
            <ul className="mt-4 grid gap-4">
              {results.map((r) => (
                <li key={r.type.id} className="card flex flex-wrap items-center justify-between gap-4" data-testid="result-card" data-free={r.free}>
                  <div>
                    <h2 className="text-xl font-bold">{pick(r.type, "name", lang)}</h2>
                    <p className="text-sm text-muted">{d.home.sleeps.replace("{n}", String(r.type.capacity))} · {t.perNight.replace("{price}", formatPrice(r.type.nightlyCents, lang))}{r.price.nights.some((n) => n.weekend) ? ` (${t.weekendNote})` : ""}</p>
                    <p className={`mt-1 text-sm ${r.free > 0 ? "text-ok" : "text-danger"}`}>{r.blackedOut ? t.blackout : r.free > 0 ? t.free.replace("{n}", String(r.free)) : t.soldOut}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-muted">{t.total}</p>
                    <p className="text-2xl font-bold" data-testid="result-total">{formatPrice(r.price.totalCents, lang)}</p>
                    {r.free > 0 && <Link href={qs(r.type.slug)} className="btn mt-2">{t.view}</Link>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {!results && all.length > 0 && (
        <ul className="mt-6 grid gap-4 sm:grid-cols-3">
          {all.map((x) => (
            <li key={x.id} className="card"><Link className="font-semibold underline" href={`/${lang}/rooms/${x.slug}`}>{pick(x, "name", lang)}</Link><p className="text-sm text-muted">{d.home.from.replace("{price}", formatPrice(x.nightlyCents, lang))}</p></li>
          ))}
        </ul>
      )}
    </div>
  );
}
