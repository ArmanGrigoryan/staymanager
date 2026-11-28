import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { addBlackoutAction, advanceAction, createRoomAction, createTypeAction, removeBlackoutAction, serviceAction, updateTypeAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { AMENITIES, addDays, nextHousekeeping } from "@/lib/rules";
import { todayStr } from "@/lib/stay";
import { requireUser } from "@/lib/session";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";

const dateOf = (d: Date) => d.toISOString().slice(0, 10);
const badge = { DIRTY: "bg-red-100 text-red-900", CLEANING: "bg-amber-100 text-amber-900", INSPECTED: "bg-blue-100 text-blue-900", READY: "bg-green-100 text-green-900" } as const;

export default async function RoomsAdmin({ params, searchParams }: PageProps<"/[lang]/admin/rooms">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const user = await requireUser(lang);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.rooms;
  const owner = user.role === "OWNER";
  const today = todayStr();
  const [types, blackouts] = await Promise.all([
    db.roomType.findMany({ include: { rooms: { orderBy: { code: "asc" } } }, orderBy: { sortOrder: "asc" } }),
    db.blackout.findMany({ where: { toDate: { gte: new Date(`${today}T00:00:00Z`) } }, orderBy: { fromDate: "asc" } }),
  ]);
  return (
    <div>
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.reservations.done} />

      <h2 className="mt-6 text-xl font-bold">{t.housekeeping}</h2>
      <ul className="mt-2 grid gap-3 md:grid-cols-2">
        {types.flatMap((ty) => ty.rooms.map((r) => ({ r, ty }))).map(({ r, ty }) => {
          const next = nextHousekeeping(r.housekeeping);
          return (
            <li key={r.id} className="card" data-testid={`room-${r.code}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong><span className="font-mono">{r.code}</span> · {pick(ty, "name", lang)}</strong>
                <span className={`rounded px-2 py-0.5 text-sm ${badge[r.housekeeping]}`} data-testid={`hk-${r.code}`}>{t.status[r.housekeeping]}</span>
              </div>
              <p className="mt-1 text-sm">{r.outOfService ? <span className="text-danger" data-testid={`oos-${r.code}`}>{t.outOfService}: {r.oosReason}</span> : t.inService}</p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                {next && <form action={advanceAction.bind(null, lang, r.id)}><button className="btn" data-testid={`btn-advance-${r.code}`}>{t.next[r.housekeeping as "DIRTY" | "CLEANING" | "INSPECTED"]}</button></form>}
                {r.outOfService ? (
                  <form action={serviceAction.bind(null, lang, r.id, false)}><button className="btn btn-ghost" data-testid={`btn-restore-${r.code}`}>{t.putBack}</button></form>
                ) : (
                  <form action={serviceAction.bind(null, lang, r.id, true)} className="flex flex-wrap items-end gap-2" aria-label={`${t.takeOut} ${r.code}`}>
                    <div><label className="label" htmlFor={`why-${r.id}`}>{t.reason}</label><input id={`why-${r.id}`} name="reason" className="field w-44" required minLength={3} maxLength={120} /></div>
                    <button className="btn btn-ghost" data-testid={`btn-oos-${r.code}`}>{t.takeOut}</button>
                  </form>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <h2 className="mt-10 text-xl font-bold">{t.rates}</h2>
      <ul className="mt-2 grid gap-3">
        {types.map((ty) => (
          <li key={ty.id} className="card">
            <strong>{pick(ty, "name", lang)}</strong> <span className="text-sm text-muted">· {t.capacity}: {ty.capacity} · {t.rooms}: {ty.rooms.map((r) => r.code).join(", ")}</span>
            {owner && (
              <>
                <form action={updateTypeAction.bind(null, lang, ty.id)} className="mt-2 flex flex-wrap items-end gap-3">
                  <div><label className="label" htmlFor={`n-${ty.id}`}>{t.nightly}</label><input id={`n-${ty.id}`} name="nightly" type="number" step="0.01" min="0" defaultValue={(ty.nightlyCents / 100).toFixed(2)} className="field w-32" /></div>
                  <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={ty.active} /> {t.active}</label>
                  <button className="btn btn-ghost">{t.save}</button>
                  <p className="w-full text-xs text-muted">{t.rateNote}</p>
                </form>
                <form action={createRoomAction.bind(null, lang, ty.id)} className="mt-2 flex flex-wrap items-end gap-2">
                  <div><label className="label" htmlFor={`c-${ty.id}`}>{t.code}</label><input id={`c-${ty.id}`} name="code" className="field w-28" required maxLength={8} /></div>
                  <button className="btn btn-ghost">{t.addRoom}</button>
                </form>
              </>
            )}
          </li>
        ))}
      </ul>
      {owner && (
        <form action={createTypeAction.bind(null, lang)} className="card mt-3 grid gap-3 md:grid-cols-3" aria-label={t.addType}>
          <h3 className="text-lg font-bold md:col-span-3">{t.addType}</h3>
          <div><label className="label" htmlFor="nt-name">{t.typeName}</label><input id="nt-name" name="name" className="field" required minLength={2} maxLength={60} /></div>
          <div><label className="label" htmlFor="nt-cap">{t.capacity}</label><input id="nt-cap" name="capacity" type="number" min={1} max={8} defaultValue={2} className="field" required /></div>
          <div><label className="label" htmlFor="nt-rate">{t.nightly}</label><input id="nt-rate" name="nightly" type="number" step="0.01" min="0" className="field" required /></div>
          <fieldset className="md:col-span-3"><legend className="label">{t.amenities}</legend>
            <div className="flex flex-wrap gap-3">{AMENITIES.map((a) => <label key={a} className="flex min-h-11 items-center gap-2"><input type="checkbox" name="amenity" value={a} /> {d.amenity[a]}</label>)}</div></fieldset>
          <div><button className="btn">{t.create}</button></div>
        </form>
      )}

      <h2 className="mt-10 text-xl font-bold">{t.blackouts}</h2>
      {blackouts.length === 0 ? <p className="mt-2 text-muted">{t.noBlackouts}</p> : (
        <ul className="mt-2 grid gap-2">
          {blackouts.map((b) => (
            <li key={b.id} className="card flex flex-wrap items-center justify-between gap-2 py-2" data-testid="blackout-row">
              <span>{dateOf(b.fromDate)} → {dateOf(b.toDate)} · {b.reason}</span>
              {owner && <form action={removeBlackoutAction.bind(null, lang, b.id)}><button className="underline">{t.remove}</button></form>}
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <form action={addBlackoutAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-end gap-3" aria-label={t.addBlackout}>
          <div><label className="label" htmlFor="bo-from">{t.from}</label><input id="bo-from" name="from" type="date" min={today} className="field" required /></div>
          <div><label className="label" htmlFor="bo-to">{t.to}</label><input id="bo-to" name="to" type="date" min={today} max={addDays(today, 730)} className="field" required /></div>
          <div><label className="label" htmlFor="bo-why">{t.reason}</label><input id="bo-why" name="reason" className="field w-56" required minLength={3} maxLength={120} /></div>
          <button className="btn" data-testid="btn-add-blackout">{t.addBlackout}</button>
        </form>
      )}
    </div>
  );
}
