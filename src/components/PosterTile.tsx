import { Bookmark, Check, Play } from "lucide-react";
import type { MyFilm } from "@/lib/filmStatus";
import type { Film } from "@/lib/types";
import { Poster } from "./Poster";

// A tappable poster with its title, a "N picks" badge and your status.
export function PosterTile({
  film,
  count,
  mine,
  onOpen,
  marking = false,
  className = "",
}: {
  film: Film;
  count?: number;
  mine?: MyFilm;
  onOpen: () => void;
  // "Mark what you've seen" mode: every poster becomes a tick box.
  marking?: boolean;
  className?: string;
}) {
  const seen = mine?.status === "watched";
  return (
    <button
      onClick={onOpen}
      aria-pressed={marking ? seen : undefined}
      className={`group block text-left ${className}`}
    >
      <div className={`relative transition duration-200 group-active:scale-[0.97] ${marking && seen ? "opacity-55" : ""}`}>
        <Poster path={film.poster_path} title={film.title} />
        {marking && !seen && (
          <span
            className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full border-[1.5px] border-white/70 bg-black/55"
            aria-hidden
          />
        )}
        {seen && marking && (
          <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-good text-bg" aria-hidden>
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        )}
        {seen && !marking && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-black/70 p-1 text-good backdrop-blur" aria-label="Seen">
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
        )}
        {!marking && mine?.status === "watching" && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-accent p-1 text-accent-ink" aria-label="Watching now">
            <Play className="h-3 w-3" fill="currentColor" />
          </span>
        )}
        {film.media_type === "tv" && (
          <span className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1 py-px text-[9px] font-semibold tracking-wider text-accent backdrop-blur">
            SERIES
          </span>
        )}
        {!marking && mine?.status === "watchlist" && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-black/70 p-1 text-accent backdrop-blur" aria-label="On your list">
            <Bookmark className="h-3 w-3" fill="currentColor" />
          </span>
        )}
        {count && count > 1 ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-accent backdrop-blur">
            ×{count}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 line-clamp-1 text-[13px] leading-tight font-medium">{film.title}</p>
      <p className="text-[11px] text-faint">
        {film.release_year ?? ""}
        {film.media_type === "tv" && film.seasons ? ` · ${film.seasons} season${film.seasons === 1 ? "" : "s"}` : ""}
      </p>
    </button>
  );
}
