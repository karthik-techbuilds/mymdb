import type { ReactNode } from "react";

// A titled, horizontally scrolling row of posters.
export function Shelf({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="animate-rise">
      <div className="mb-2.5 flex items-baseline justify-between">
        <h2 className="display text-[22px]">{title}</h2>
        <span className="text-xs text-faint">
          {count} {count === 1 ? "title" : "titles"}
        </span>
      </div>
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [&>*]:w-[104px] [&>*]:shrink-0">
        {children}
      </div>
    </section>
  );
}
