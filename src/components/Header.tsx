import Link from "next/link";
import type { Dictionary } from "@/app/[lang]/dictionaries";
import type { Lang } from "@/lib/site";
import { LangSwitcher } from "./LangSwitcher";

export function Header({ lang, dict }: { lang: Lang; dict: Dictionary }) {
  const links = [
    { href: `/${lang}`, label: dict.nav.home },
    { href: `/${lang}/equipment`, label: dict.nav.equipment },
    { href: `/${lang}/manage`, label: dict.nav.manage },
  ];
  return (
    <header className="border-b border-line bg-surface no-print">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href={`/${lang}`} className="font-display text-2xl font-bold tracking-tight">
          Rent<span className="text-brass">Hub</span>
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="py-2 hover:underline">{l.label}</Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <LangSwitcher lang={lang} label={dict.nav.language} />
        </div>
      </div>
    </header>
  );
}
