# StayManager

A demo guesthouse website and back office: guests search availability by dates and party size, see the full price (nightly rate, weekend uplift, city tax), and book a room type; staff manage reservations, check guests in and out, housekeeping, out-of-service rooms, rates and blackout dates.

All businesses, people and prices are fictional. Payment is simulated: no payment details are collected and nothing is charged.

## Features

**Public site (EN / NL / FR)**
- Home with room types, amenities, a gallery (placeholders), policies and location placeholder; availability search (`check-in`, `check-out`, `guests`) showing, per room type, rooms left and the total for the stay.
- Room page: amenities, per-night price breakdown (weekend nights marked), city tax, total, cancellation terms and the booking form. The system assigns the first free room.
- Private booking page (`/{lang}/booking/{token}`) with the breakdown and a **Cancel** button (free until N days before arrival, otherwise the first night).
- SEO: per-page metadata and hreflang, sitemap with room pages, `robots.txt`, `BedAndBreakfast` / `HotelRoom` JSON-LD from real data only. Booking, admin and login pages are `noindex`.

**Back office (`/{lang}/admin`, login required, roles OWNER / STAFF)**
- Dashboard: occupancy tonight, arrivals and departures today (with room readiness), guests in house, rooms to clean, estimated revenue this month.
- Calendar: one row per room for 21 nights (R reserved, I in house, B blackout, ✕ out of service).
- Reservations: staff booking of a **specific room**, check-in, check-out, cancel.
- Rooms and housekeeping: dirty → cleaning → inspected → ready (one step at a time), out-of-service toggle with reason, owner: rates, add rooms and room types, blackout dates. Guests list, activity log (owner).

**Rules (tested)**
- A stay's check-out day is not a night: leaving and arriving on the same day is fine, sharing a night is not. Overlaps are refused twice: by a check under a lock, and by a PostgreSQL **exclusion constraint** on `(room, daterange [checkIn, checkOut))`. 8 simultaneous requests for the last room: exactly one wins.
- Out-of-service rooms are never assigned; a room with an unfinished stay cannot be taken out of service. Blackout nights cannot be booked and a blackout cannot cover an active stay. Over-capacity parties are refused.
- Check-in only from the arrival date and only into a room that is in service and **ready**; check-out makes the room dirty, so it cannot receive the next guest until housekeeping has finished.
- Friday and Saturday nights cost 15% more, city tax is charged per guest per night, prices are always recomputed on the server.

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Vitest · Playwright. Dictionary i18n with a key-parity check.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it
npm run dev
```
Demo logins (fake): `owner@staymanager.demo` (owner), `desk@staymanager.demo` (front desk), password `demo1234`.

## Tests
```bash
npx vitest run              # 16 rule unit tests + 17 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
No emails, payments or guest accounts; no photos (gallery placeholders); one rate per room type (no seasons besides the weekend uplift and blackouts); no room moves; polling instead of WebSockets.
