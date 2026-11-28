# PROJECT_STATUS – 14 StayManager

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/staymanager (branch `main`)
- Live demo: https://staymanager-five.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake): `owner@staymanager.demo` (owner), `desk@staymanager.demo` (front desk), password `demo1234`

## Architecture
Same foundation as 01-13, new domain: RoomType (rate, capacity, amenities), Room (housekeeping status, out-of-service), Blackout, Guest, Reservation (price snapshot, first-night amount), Setting (weekend uplift, city tax, cancellation window, max nights). Pure rules in `src/lib/rules.ts` (night counting with check-out not a night, stay validation, weekend-night pricing, half-open overlap, blackouts, cancellation fee, check-in/out workflow, housekeeping steps, check-in readiness, occupancy); `src/lib/stay.ts` is the service layer (one hotel-wide advisory lock, first-free-room assignment, guarded status changes, housekeeping, out-of-service, blackouts). Raw SQL in the migration adds the `btree_gist` exclusion constraint with a half-open daterange plus CHECK constraints.

## Verified (actually run)
- `npx vitest run`: 33 passed (16 rules incl. leap-year and year-end nights, weekend pricing, same-day turnover, blackout edges, cancellation fee, workflow, housekeeping, readiness; 17 integration: server-side price recomputation, weekend uplift, next-room assignment and refusal when full, same-day turnover, staff room pick, out-of-service never assigned, database exclusion constraint refuses an overlap, 8 simultaneous requests -> exactly one wins, capacity and validation, availability search with price, blackouts, free vs first-night cancellation, the full demo workflow book/block/check-in/check-out/dirty/clean/offer again, check-in timing and room state, out-of-service refused with upcoming stay, rate change affects only future bookings, calendar cells).
- Playwright e2e locally: 7 passed (EN/NL/FR, search with party size, URL date validation, sitemap/robots/404; login guard and role limits; owner creates room type and rooms, search total equals room-page total equals booking total, overlap refused in search and on the room page, same-day turnover allowed; blackout over a stay refused, blackout blocks booking, leaving the morning it starts is fine; early cancellation free, late cancellation charges the first night; check-in, check-out making the room dirty, check-in refused on a not-ready room, housekeeping dirty -> cleaning -> inspected -> ready, then check-in works; out-of-service room not offered and not counted).
- Playwright e2e against the production URL: 7 passed.
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma` clean; `node scripts/check-i18n.mjs` ok.
- E2E steps that need "time to pass" (late cancellation) move the stay dates with SQL.

## Known limitations
- No emails/payments/guest accounts; payment is simulated. Gallery tiles are placeholders (no photos).
- One nightly rate per room type; no seasonal rates, packages or discounts; no room moves/upgrades; no no-show handling.
- A guest cannot choose a specific room; staff can. Staff cannot edit settings (weekend uplift, city tax, cancellation window) from the UI; they are set in the database/seed.
- Accessibility audit / Lighthouse not run; layouts not screenshot-reviewed.
- Demo and production share one Neon database; `npx prisma db seed` resets it.

## Next action
Project 15 (EventPass).
