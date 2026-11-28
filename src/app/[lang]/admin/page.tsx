import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { db } from "@/lib/db";
import { occupancyPct, occupiesNight, roomCheckInStatus } from "@/lib/rules";
import { todayStr } from "@/lib/stay";
import { requireUser } from "@/lib/session";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";

const dateOf = (d: Date) => d.toISOString().slice(0, 10);

export default async function Dashboard({ params, searchParams }: PageProps<"/[lang]/admin">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.dashboard;
  const today = todayStr();
  const [yy, mm] = today.split("-").map(Number);
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, "0")}-01`;
  const [rooms, active, monthRes] = await Promise.all([
    db.room.findMany(),
    db.reservation.findMany({ where: { status: { in: ["CONFIRMED", "CHECKED_IN"] }, checkOut: { gte: new Date(`${today}T00:00:00Z`) } }, include: { room: true, guest: { select: { name: true } } }, orderBy: { checkIn: "asc" } }),
    db.reservation.findMany({ where: { status: { in: ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"] }, checkIn: { gte: new Date(`${monthStart}T00:00:00Z`), lt: new Date(`${monthEnd}T00:00:00Z`) } }, select: { totalCents: true } }),
  ]);
  const sellable = rooms.filter((r) => !r.outOfService);
  const sellableIds = new Set(sellable.map((r) => r.id));
  const tonight = active.filter((r) => occupiesNight(dateOf(r.checkIn), dateOf(r.checkOut), today));
  const occupied = tonight.filter((r) => sellableIds.has(r.roomId)).length;
  const arrivals = active.filter((r) => r.status === "CONFIRMED" && dateOf(r.checkIn) === today);
  const departures = active.filter((r) => r.status === "CHECKED_IN" && dateOf(r.checkOut) === today);
  const inHouse = active.filter((r) => r.status === "CHECKED_IN");
  const toClean = rooms.filter((r) => r.housekeeping !== "READY");
  const revenue = monthRes.reduce((n, r) => n + r.totalCents, 0);
  const stats: [string, string, string][] = [
    [t.occupancy, `${occupancyPct(occupied, sellable.length)}%`, "stat-occupancy"],
    [t.arrivals, String(arrivals.length), "stat-arrivals"],
    [t.departures, String(departures.length), "stat-departures"],
    [t.inHouse, String(inHouse.reduce((n, r) => n + r.guests, 0)), "stat-inhouse"],
    [t.toClean, String(toClean.length), "stat-toclean"],
    [t.revenue, formatPrice(revenue, lang), "stat-revenue"],
  ];
  return (
    <div>
      <AutoRefresh seconds={20} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      {sp.forbidden && <p className="err mt-3" role="alert">{d.admin.forbidden}</p>}
      <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stats.map(([label, value, id]) => (
          <div key={id} className="card"><dt className="text-sm text-muted">{label}</dt><dd className="mt-1 text-3xl font-bold" data-testid={id}>{value}</dd></div>
        ))}
      </dl>
      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section>
          <h2 className="text-xl font-bold">{t.arrivalsList}</h2>
          {arrivals.length === 0 ? <p className="mt-2 text-muted">{t.none}</p> : (
            <ul className="mt-2 grid gap-2" data-testid="arrivals-list">
              {arrivals.map((r) => {
                const ok = roomCheckInStatus(r.room.housekeeping, r.room.outOfService) === "OK";
                return <li key={r.id} className="card flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{r.guest.name} · {t.room} <span className="font-mono">{r.room.code}</span></span><strong className={ok ? "text-ok" : "text-danger"}>{ok ? t.ready : t.notReady}</strong></li>;
              })}
            </ul>
          )}
        </section>
        <section>
          <h2 className="text-xl font-bold">{t.departuresList}</h2>
          {departures.length === 0 ? <p className="mt-2 text-muted">{t.none}</p> : (
            <ul className="mt-2 grid gap-2" data-testid="departures-list">
              {departures.map((r) => <li key={r.id} className="card flex justify-between py-2 text-sm"><span>{r.guest.name}</span><span>{t.room} <span className="font-mono">{r.room.code}</span></span></li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
