import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { cancelAction, checkInAction, checkOutAction, staffBookAction } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { addDays, checkMove, roomCheckInStatus, type ResStatus } from "@/lib/rules";
import { todayStr } from "@/lib/stay";
import { requireUser } from "@/lib/session";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";

const STATUSES = ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED"] as const;
const dateOf = (d: Date) => d.toISOString().slice(0, 10);

export default async function Reservations({ params, searchParams }: PageProps<"/[lang]/admin/reservations">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const d = await getDictionary(lang);
  const t = d.admin.reservations;
  const today = todayStr();
  const money = (c: number) => formatPrice(c, lang);
  const [rows, rooms] = await Promise.all([
    db.reservation.findMany({ where: status ? { status } : {}, include: { room: true, guest: true }, orderBy: [{ checkIn: "desc" }, { resNo: "desc" }], take: 60 }),
    db.room.findMany({ where: { outOfService: false }, include: { type: { select: { nameEn: true, capacity: true } } }, orderBy: { code: "asc" } }),
  ]);
  const extra = typeof sp.cancelled === "string" ? t.cancelled.replace("{fee}", money(Number(sp.cancelled))) : undefined;
  return (
    <div>
      <AutoRefresh seconds={30} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={t.done} extra={extra} />

      <form action={staffBookAction.bind(null, lang)} className="card mt-6 flex flex-wrap items-end gap-3" aria-label={t.newTitle}>
        <h2 className="w-full text-lg font-bold">{t.newTitle}</h2>
        <div><label className="label" htmlFor="nb-room">{t.room}</label>
          <select id="nb-room" name="room" className="field">{rooms.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.type.nameEn} ({r.type.capacity})</option>)}</select></div>
        <div><label className="label" htmlFor="nb-in">{t.checkInDate}</label><input id="nb-in" name="in" type="date" min={today} className="field" required /></div>
        <div><label className="label" htmlFor="nb-out">{t.checkOutDate}</label><input id="nb-out" name="out" type="date" min={addDays(today, 1)} className="field" required /></div>
        <div><label className="label" htmlFor="nb-g">{t.guests}</label><input id="nb-g" name="guests" type="number" min={1} max={8} defaultValue={2} className="field w-24" required /></div>
        <div><label className="label" htmlFor="nb-name">{t.name}</label><input id="nb-name" name="name" className="field w-44" required minLength={2} maxLength={80} /></div>
        <div><label className="label" htmlFor="nb-email">{t.email}</label><input id="nb-email" name="email" type="email" className="field w-52" required maxLength={120} /></div>
        <button className="btn" data-testid="btn-staff-book">{t.create}</button>
      </form>

      <form method="get" className="mt-6 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="status">{d.booking.status}</label>
          <select id="status" name="status" defaultValue={status ?? ""} className="field"><option value="">{t.all}</option>{STATUSES.map((s) => <option key={s} value={s}>{d.booking.statuses[s]}</option>)}</select></div>
        <button className="btn btn-ghost">{t.filter}</button>
      </form>

      {rows.length === 0 ? <p className="mt-6 text-muted">{t.empty}</p> : (
        <ul className="mt-4 grid gap-3">
          {rows.map((r) => {
            const inD = dateOf(r.checkIn), outD = dateOf(r.checkOut);
            const canIn = r.status === "CONFIRMED" && checkMove("CONFIRMED", "CHECKED_IN", inD, outD, today) === "OK";
            const roomOk = roomCheckInStatus(r.room.housekeeping, r.room.outOfService) === "OK";
            return (
              <li key={r.id} className="card" data-testid="res-row" data-res={r.resNo}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>#{r.resNo} · {r.guest.name} · {t.room} <span className="font-mono">{r.room.code}</span></strong>
                  <span className="rounded bg-white px-2 py-0.5 text-sm" data-testid="row-status">{d.booking.statuses[r.status as ResStatus]}</span>
                </div>
                <p className="text-sm text-muted">{t.dates}: {inD} → {outD} ({r.nights}) · {t.guests}: {r.guests} · {t.total}: {money(r.totalCents)}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {canIn && <form action={checkInAction.bind(null, lang, r.id)}><button className="btn" data-testid="btn-checkin">{t.checkIn}</button></form>}
                  {canIn && !roomOk && <span className="text-sm text-danger" data-testid="room-not-ready">{t.notReady}: {d.admin.rooms.status[r.room.housekeeping]}</span>}
                  {r.status === "CHECKED_IN" && <form action={checkOutAction.bind(null, lang, r.id)}><button className="btn" data-testid="btn-checkout">{t.checkOut}</button></form>}
                  {r.status === "CONFIRMED" && <form action={cancelAction.bind(null, lang, r.id)}><button className="btn btn-ghost" data-testid="btn-cancel">{t.cancel}</button></form>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
