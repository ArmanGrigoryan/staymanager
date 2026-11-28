import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Guests({ params }: PageProps<"/[lang]/admin/guests">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const d = await getDictionary(lang);
  const t = d.admin.guests;
  const rows = await db.guest.findMany({ include: { reservations: { include: { room: { select: { code: true } } }, orderBy: { checkIn: "desc" }, take: 5 } }, orderBy: { name: "asc" }, take: 100 });
  return (
    <div>
      <h1 className="text-3xl font-bold">{t.title}</h1>
      {rows.length === 0 ? <p className="mt-6 text-muted">{t.empty}</p> : (
        <ul className="mt-4 grid gap-3">
          {rows.map((g) => (
            <li key={g.id} className="card">
              <strong>{g.name}</strong> <span className="text-sm text-muted">{g.email}{g.phone ? ` · ${g.phone}` : ""}</span>
              <p className="mt-1 text-sm text-muted">{t.bookings}: {g.reservations.map((r) => `#${r.resNo} ${r.room.code} (${d.booking.statuses[r.status]}, ${formatPrice(r.totalCents, lang)})`).join("; ") || "—"}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
