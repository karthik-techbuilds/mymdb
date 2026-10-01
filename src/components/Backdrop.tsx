/* eslint-disable @next/next/no-img-element */
import { backdropUrl, posterUrl } from "@/lib/format";
import type { Film } from "@/lib/types";

// Wide still from the film fading into the card. Falls back to a blurred poster.
export function Backdrop({ film, className = "" }: { film: Pick<Film, "backdrop_path" | "poster_path">; className?: string }) {
  const wide = backdropUrl(film.backdrop_path);
  const src = wide ?? posterUrl(film.poster_path, "w342");
  return (
    <div className={`pointer-events-none absolute inset-x-0 top-0 overflow-hidden ${className}`} aria-hidden>
      {src && (
        <img
          src={src}
          alt=""
          className={`h-full w-full object-cover ${wide ? "opacity-70" : "scale-125 opacity-50 blur-2xl"}`}
        />
      )}
      <div className="absolute inset-0 bg-linear-to-b from-black/10 via-surface/60 to-surface" />
    </div>
  );
}
