import { formatRuntime, languageName } from "@/lib/format";
import type { Film } from "@/lib/types";

export function FilmMeta({
  film,
  className = "",
}: {
  film: Pick<Film, "media_type" | "release_year" | "original_language" | "runtime" | "genres" | "seasons">;
  className?: string;
}) {
  const series = film.media_type === "tv";
  const bits = [
    film.release_year,
    languageName(film.original_language),
    series && film.seasons ? `${film.seasons} season${film.seasons === 1 ? "" : "s"}` : null,
    series ? film.runtime && `${formatRuntime(film.runtime)} episodes` : formatRuntime(film.runtime),
  ].filter(Boolean);
  return (
    <div className={className}>
      <p className="text-sm text-muted">
        {series && <SeriesTag className="mr-2 align-[1px]" />}
        {bits.join("  ·  ")}
      </p>
      {film.genres.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {film.genres.slice(0, 3).map((g) => (
            <span key={g} className="rounded-full bg-surface-3/80 px-2 py-0.5 text-[11px] text-muted">
              {g}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SeriesTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block rounded-md border border-accent/40 px-1.5 py-px text-[10px] font-semibold tracking-wider text-accent uppercase ${className}`}
    >
      Series
    </span>
  );
}
