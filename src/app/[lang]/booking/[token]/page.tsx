import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { db } from "@/lib/db";
import { addDays, cancellationFee } from "@/lib/rules";
import { StayError, cancelReservation, getSettings, todayStr } from "@/lib/stay";
import { formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function BookingPage({ params, searchParams }: PageProps<"/[lang]/booking/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.booking;
  const r = await db.reservation.findUnique({ where: { token }, include: { room: { include: { type: true } } } });
  if (!r) notFound();
  const s = await getSettings();
  const today = todayStr();
  const checkIn = r.checkIn.toISOString().slice(0, 10);
  const checkOut = r.checkOut.toISOString().slice(0, 10);
  const money = (c: number) => formatPrice(c, lang);
  const fee = cancellationFee(r.firstNightCents, checkIn, today, s.cancelFreeDays);

  async function cancel() {
    "use server";
    try {
      await cancelReservation({ token }, "guest");
    } catch (e) {
      if (!(e instanceof StayError)) throw e;
    }
    redirect(`/${lang}/booking/${token}`);
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <AutoRefresh seconds={15} />
      <h1 className="text-4xl font-bold">{t.title}</h1>
      {sp.new && <p className="mt-3 text-lg text-ok" role="status">{t.thanks}</p>}
      <div className="card mt-6 grid gap-1">
        <p><strong>{t.no} #{r.resNo}</strong> · <span data-testid="booking-status">{t.statuses[r.status]}</span></p>
        <p>{t.type}: {pick(r.room.type, "name", lang)}</p>
        <p>{t.dates}: <time dateTime={checkIn}>{checkIn}</time> → <time dateTime={checkOut}>{checkOut}</time> ({t.nights.replace("{n}", String(r.nights))}) · {t.guests}: {r.guests}</p>
        <p className="text-sm text-muted">{t.checkInInfo}</p>
      </div>
      <div className="card mt-4">
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          <dt>{t.accommodation}</dt><dd>{money(r.accommodationCents)}</dd>
          <dt>{t.tax}</dt><dd>{money(r.taxCents)}</dd>
          <dt className="font-bold">{t.total}</dt><dd className="font-bold" data-testid="booking-total">{money(r.totalCents)}</dd>
          {r.cancelFeeCents > 0 && (<><dt>{t.cancelFee}</dt><dd data-testid="booking-fee">{money(r.cancelFeeCents)}</dd></>)}
        </dl>
      </div>
      {r.status === "CONFIRMED" && (
        <form action={cancel} className="mt-6">
          <p className="mb-2 text-sm">{fee === 0 ? t.cancelFree.replace("{date}", addDays(checkIn, -s.cancelFreeDays)) : t.cancelFeeNote.replace("{fee}", money(fee))}</p>
          <button className="btn btn-danger" data-testid="cancel">{t.cancel}</button>
        </form>
      )}
      <p className="mt-6 text-sm text-muted">{t.keep} <span className="break-all font-mono">/{lang}/booking/{token}</span></p>
      <p className="mt-1 text-sm text-muted">{t.demoNote}</p>
    </div>
  );
}
