/* eslint-disable @next/next/no-img-element -- TMDB serves sized images; no need to proxy them */
import { Film as FilmIcon } from "lucide-react";
import { posterUrl } from "@/lib/format";

export function Poster({
  path,
  title,
  size = "w342",
  className = "",
}: {
  path: string | null | undefined;
  title: string;
  size?: "w185" | "w342" | "w500";
  className?: string;
}) {
  const src = posterUrl(path, size);
  return (
    <div
      className={`relative aspect-[2/3] overflow-hidden rounded-xl bg-surface-2 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.8)] ring-1 ring-white/5 ${className}`}
    >
      {src ? (
        <img src={src} alt={`${title} poster`} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-2 text-center text-xs text-faint">
          <FilmIcon className="h-5 w-5" />
          {title}
        </div>
      )}
    </div>
  );
}
