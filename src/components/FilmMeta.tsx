import { formatRuntime, languageName } from "@/lib/format";
import type { Film } from "@/lib/types";

export function FilmMeta({
  film,
  className = "",
}: {
  film: Pick<Film, "release_year" | "original_language" | "runtime" | "genres">;
  className?: string;
}) {
  const bits = [film.release_year, languageName(film.original_language), formatRuntime(film.runtime)].filter(Boolean);
  return (
    <div className={className}>
      <p className="text-sm text-muted">{bits.join("  ·  ")}</p>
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
