import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { locales, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

// Public pages only: home, rooms and active room-type pages. Admin, login and booking links are excluded.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const types = await db.roomType.findMany({ where: { active: true }, select: { slug: true } });
  const paths = ["", "/rooms", ...types.map((t) => `/rooms/${t.slug}`)];
  return paths.flatMap((p) =>
    locales.map((l) => ({
      url: `${siteUrl}/${l}${p}`,
      changeFrequency: "weekly" as const,
      priority: p === "" ? 1 : p === "/rooms" ? 0.8 : 0.6,
      alternates: { languages: Object.fromEntries(locales.map((x) => [x, `${siteUrl}/${x}${p}`])) },
    })),
  );
}
