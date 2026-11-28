import "dotenv/config";
import pg from "pg";

const connect = async () => {
  const c = new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  await c.connect();
  return c;
};

/** Removes the room types, rooms, stays, guests and blackouts an e2e run created (rooms whose code starts with E, demo rooms are numeric). */
export async function cleanup(emailDomain: string) {
  const c = await connect();
  try {
    const rooms = (await c.query(`select id, "typeId" from "Room" where code like 'E%'`)).rows;
    await c.query(`delete from "Reservation" where "roomId" = any($1)`, [rooms.map((r) => r.id)]);
    await c.query(`delete from "Guest" where email like $1`, [`%${emailDomain}`]);
    await c.query(`delete from "Blackout" where reason like 'E2E%'`);
    await c.query(`delete from "Room" where id = any($1)`, [rooms.map((r) => r.id)]);
    await c.query(`delete from "RoomType" where "nameEn" like 'E2E Suite%'`);
  } finally {
    await c.end();
  }
}

/** Moves a stay in time (as if days had passed): offsets are in days from today (UTC). */
export async function shiftStay(token: string, inOffset: number, outOffset: number) {
  const c = await connect();
  try {
    await c.query(
      `update "Reservation" set "checkIn" = ((now() at time zone 'utc')::date + $2::int), "checkOut" = ((now() at time zone 'utc')::date + $3::int) where token = $1`,
      [token, inOffset, outOffset],
    );
  } finally {
    await c.end();
  }
}
