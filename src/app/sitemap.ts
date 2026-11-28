import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { locales, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

// Public pages only: home, equipment list and active equipment pages. Admin, login and reservation links are excluded.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const items = await db.equipment.findMany({ where: { active: true }, select: { slug: true } });
  const paths = ["", "/equipment", ...items.map((e) => `/equipment/${e.slug}`)];
  return paths.flatMap((p) =>
    locales.map((l) => ({
      url: `${siteUrl}/${l}${p}`,
      changeFrequency: "weekly" as const,
      priority: p === "" ? 1 : p === "/equipment" ? 0.8 : 0.6,
      alternates: { languages: Object.fromEntries(locales.map((x) => [x, `${siteUrl}/${x}${p}`])) },
    })),
  );
}
