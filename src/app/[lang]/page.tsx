import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "./dictionaries";
import { db } from "@/lib/db";
import { AMENITIES } from "@/lib/rules";
import { getSettings, todayStr } from "@/lib/stay";
import { addDays } from "@/lib/rules";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.homeTitle, description: d.meta.homeDesc, alternates: alternates(lang) };
}

const TILES = ["garden", "breakfast", "lounge", "attic"] as const;
const TONES = ["#d7e8dc", "#efe3c8", "#dde3ee", "#e8d9d4"];

export default async function Home({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const h = d.home;
  const [types, s] = await Promise.all([db.roomType.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }), getSettings()]);
  const today = todayStr();
  const policies = h.policies.replace("{days}", String(s.cancelFreeDays)).replace("{pct}", String(s.weekendPct)).replace("{tax}", formatPrice(s.taxCents, lang)).replace("{max}", String(s.maxNights));
  const ld = { "@context": "https://schema.org", "@type": "BedAndBreakfast", name: "StayManager Demo Guesthouse", description: d.meta.homeDesc, checkinTime: "15:00", checkoutTime: "11:00" };
  return (
    <div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <section className="bg-charcoal text-[#f1f6f2]">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <p className="text-sm uppercase tracking-widest opacity-80">{h.eyebrow}</p>
          <h1 className="mt-2 max-w-2xl text-5xl font-bold">{h.title}</h1>
          <p className="mt-4 max-w-xl text-lg opacity-90">{h.lead}</p>
          <form action={`/${lang}/rooms`} method="get" className="mt-8 flex flex-wrap items-end gap-3" aria-label={h.cta}>
            <div><label className="label" htmlFor="h-in">{d.search.checkIn}</label><input id="h-in" name="in" type="date" min={today} className="field text-ink" required /></div>
            <div><label className="label" htmlFor="h-out">{d.search.checkOut}</label><input id="h-out" name="out" type="date" min={addDays(today, 1)} className="field text-ink" required /></div>
            <div><label className="label" htmlFor="h-g">{d.search.guests}</label><input id="h-g" name="guests" type="number" min={1} max={8} defaultValue={2} className="field w-24 text-ink" required /></div>
            <button className="btn" style={{ background: "#9fd8b8", color: "#1f2a22", borderColor: "#9fd8b8" }}>{h.cta}</button>
          </form>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-12">
        <h2 className="text-2xl font-bold">{h.roomsTitle}</h2>
        <ul className="mt-4 grid gap-4 md:grid-cols-3">
          {types.map((t) => (
            <li key={t.id} className="card" data-testid="room-type-card">
              <h3 className="text-xl font-bold"><Link href={`/${lang}/rooms/${t.slug}`} className="underline">{pick(t, "name", lang)}</Link></h3>
              <p className="mt-1 text-sm text-muted">{pick(t, "desc", lang)}</p>
              <p className="mt-2 font-semibold">{h.from.replace("{price}", formatPrice(t.nightlyCents, lang))}</p>
              <p className="text-sm">{h.sleeps.replace("{n}", String(t.capacity))}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="mx-auto max-w-6xl px-4">
        <h2 className="text-2xl font-bold">{h.amenitiesTitle}</h2>
        <ul className="mt-3 flex flex-wrap gap-2">{AMENITIES.map((a) => <li key={a} className="rounded border border-line bg-white px-3 py-1 text-sm">{d.amenity[a]}</li>)}</ul>
        <h2 className="mt-10 text-2xl font-bold">{h.galleryTitle}</h2>
        <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          {TILES.map((k, i) => <li key={k} className="flex h-28 items-end rounded p-2 text-sm font-semibold text-ink" style={{ background: TONES[i] }} role="img" aria-label={d.gallery[k]}>{d.gallery[k]}</li>)}
        </ul>
        <p className="mt-2 text-xs text-muted">{h.galleryNote}</p>
      </section>
      <section className="mx-auto mt-10 grid max-w-6xl gap-4 px-4 md:grid-cols-2">
        <div className="card"><h2 className="text-xl font-bold">{h.policiesTitle}</h2><p className="mt-2">{policies}</p></div>
        <div className="card"><h2 className="text-xl font-bold">{h.locationTitle}</h2><p className="mt-2">{h.location}</p></div>
      </section>
    </div>
  );
}
