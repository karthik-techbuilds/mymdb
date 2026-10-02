"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleUser, Dices, House, LibraryBig, Users, type LucideIcon } from "lucide-react";

type Tab = { href: string; label: string; Icon: LucideIcon };
const left: Tab[] = [
  { href: "/", label: "Home", Icon: House },
  { href: "/library", label: "Library", Icon: LibraryBig },
];
const right: Tab[] = [
  { href: "/groups", label: "Groups", Icon: Users },
  { href: "/you", label: "You", Icon: CircleUser },
];

// Four tabs with "Pick for me" as a raised dice in the middle.
export function BottomNav() {
  const pathname = usePathname();
  const picking = pathname.startsWith("/pick");
  const tab = ({ href, label, Icon }: Tab) => {
    const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
    return (
      <li key={href} className="flex-1">
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-medium transition ${
            active ? "text-accent" : "text-faint hover:text-muted"
          }`}
        >
          <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.8} />
          {label}
        </Link>
      </li>
    );
  };

  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <ul className="mx-auto flex max-w-md items-center rounded-[22px] border border-line bg-surface/90 px-1.5 py-1 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl">
        {left.map(tab)}
        <li className="flex flex-1 justify-center">
          <Link
            href="/pick"
            aria-label="Pick for me"
            aria-current={picking ? "page" : undefined}
            className={`-mt-8 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-linear-to-b from-accent to-accent-2 text-accent-ink shadow-[0_12px_30px_-8px_rgb(242_181_68/0.7),0_0_0_6px_var(--bg)] transition active:scale-95 ${
              picking ? "ring-2 ring-accent/60 ring-offset-4 ring-offset-bg" : ""
            }`}
          >
            <Dices className="h-7 w-7" />
          </Link>
        </li>
        {right.map(tab)}
      </ul>
    </nav>
  );
}
