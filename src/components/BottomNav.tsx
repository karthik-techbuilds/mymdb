"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Dices, LayoutGrid, Users } from "lucide-react";

const tabs = [
  { href: "/", label: "Pick", Icon: Dices },
  { href: "/browse", label: "Browse", Icon: LayoutGrid },
  { href: "/groups", label: "Groups", Icon: Users },
  { href: "/me", label: "My list", Icon: Bookmark },
];

export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <ul className="mx-auto flex max-w-md rounded-2xl border border-line bg-surface/85 p-1 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl">
        {tabs.map(({ href, label, Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-medium transition ${
                  active ? "bg-accent/12 text-accent" : "text-faint hover:text-muted"
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.8} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
