"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

// A simple bottom sheet: dimmed backdrop, title, scrollable body, optional sticky footer.
export function Sheet({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal aria-label={title}>
      <button className="absolute inset-0 animate-fade bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <div className="relative flex max-h-[85dvh] w-full max-w-xl animate-sheet flex-col rounded-t-[28px] border border-b-0 border-line bg-surface">
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />
        <div className="flex shrink-0 items-center justify-between px-5 pt-3 pb-2">
          <h2 className="display text-[26px]">{title}</h2>
          <button onClick={onClose} className="-mr-2 rounded-full p-2 text-muted hover:text-text" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-line px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </div>
    </div>
  );
}
