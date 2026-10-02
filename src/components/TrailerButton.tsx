import { ArrowUpRight, Play } from "lucide-react";

// Opens the trailer on YouTube (the app or the site), which works everywhere incl. installed PWAs.
export function TrailerButton({ trailerKey, className = "" }: { trailerKey: string | null | undefined; className?: string }) {
  if (!trailerKey) return null;
  return (
    <a
      href={`https://www.youtube.com/watch?v=${trailerKey}`}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-2 rounded-full bg-white/10 py-1.5 pr-3.5 pl-1.5 text-sm font-medium text-text backdrop-blur transition hover:bg-white/15 ${className}`}
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-accent-ink">
        <Play className="h-3 w-3 translate-x-[1px]" fill="currentColor" />
      </span>
      Trailer
    </a>
  );
}

// "View on IMDb" for the full cast, reviews and ratings. Falls back to an IMDb search.
export function ImdbLink({
  imdbId,
  title,
  year,
}: {
  imdbId: string | null | undefined;
  title: string;
  year: number | null | undefined;
}) {
  const href = imdbId
    ? `https://www.imdb.com/title/${imdbId}/`
    : `https://www.imdb.com/find/?q=${encodeURIComponent([title, year].filter(Boolean).join(" "))}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 py-1.5 pr-3 pl-1.5 text-sm font-medium text-text backdrop-blur transition hover:bg-white/15"
    >
      <span className="rounded bg-[#f5c518] px-1 py-px text-[10px] font-extrabold tracking-tight text-black">IMDb</span>
      More on IMDb
      <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
    </a>
  );
}
