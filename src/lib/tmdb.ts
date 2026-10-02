import "server-only";
import type { Film, MediaType, Provider, ProvidersIn, SearchResult } from "./types";

// Bump when fetchFilm starts storing something new; older cached rows refetch once.
export const DETAILS_VERSION = 3;

const API = "https://api.themoviedb.org/3";

// TMDB connections sometimes drop mid-request (ECONNRESET), and a second try
// almost always works, so retry network errors and 5xx a couple of times.
const ATTEMPTS = 3;

async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(API + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${process.env.TMDB_READ_TOKEN}`, accept: "application/json" },
        cache: "no-store",
      });
      if (res.status >= 500 && attempt < ATTEMPTS) throw new Error(`TMDB ${path}: ${res.status}`);
      if (!res.ok) throw Object.assign(new Error(`TMDB ${path} failed: ${res.status}`), { final: true });
      return (await res.json()) as T;
    } catch (e) {
      if ((e as { final?: boolean }).final || attempt >= ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
}

// Search results and details come back with film fields (title, release_date)
// or series fields (name, first_air_date); normalise to one shape.
type RawTitle = {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  original_language: string;
  poster_path: string | null;
};

const year = (date?: string) => (date ? Number(date.slice(0, 4)) || null : null);
const titleOf = (m: RawTitle) => m.title ?? m.name ?? "";
const originalOf = (m: RawTitle) => m.original_title ?? m.original_name ?? titleOf(m);
const yearOf = (m: RawTitle) => year(m.release_date ?? m.first_air_date);

// Films and series together, most relevant first (TMDB's own order).
export async function searchTitles(query: string): Promise<SearchResult[]> {
  const data = await tmdb<{ results: RawTitle[] }>("/search/multi", {
    query,
    include_adult: "false",
    language: "en-US",
    page: "1",
  });
  return data.results
    .filter((m): m is RawTitle & { media_type: MediaType } => m.media_type === "movie" || m.media_type === "tv")
    .slice(0, 14)
    .map((m) => ({
      id: `${m.media_type}:${m.id}`,
      media_type: m.media_type,
      tmdb_id: m.id,
      title: titleOf(m),
      original_title: originalOf(m),
      release_year: yearOf(m),
      original_language: m.original_language,
      poster_path: m.poster_path,
    }));
}

type RawProvider = { provider_name: string; logo_path: string | null };
type RawRegion = {
  link?: string;
  flatrate?: RawProvider[];
  free?: RawProvider[];
  ads?: RawProvider[];
  rent?: RawProvider[];
  buy?: RawProvider[];
};

const toProviders = (...lists: (RawProvider[] | undefined)[]): Provider[] => {
  const seen = new Set<string>();
  return lists
    .flatMap((l) => l ?? [])
    .filter((p) => !seen.has(p.provider_name) && seen.add(p.provider_name))
    .map((p) => ({ name: p.provider_name, logo: p.logo_path }));
};

type RawVideo = { site: string; type: string; key: string; official: boolean };

// Best YouTube trailer: official trailers first, then any trailer, then a teaser.
function pickTrailer(videos: RawVideo[] = []) {
  const yt = videos.filter((v) => v.site === "YouTube");
  const rank = (v: RawVideo) => (v.type === "Trailer" ? 0 : v.type === "Teaser" ? 2 : 4) + (v.official ? 0 : 1);
  return yt.filter((v) => v.type === "Trailer" || v.type === "Teaser").sort((a, b) => rank(a) - rank(b))[0]?.key ?? null;
}

type RawDetails = RawTitle & {
  genres: { name: string }[];
  overview: string;
  backdrop_path: string | null;
  tagline: string;
  runtime?: number | null; // films
  episode_run_time?: number[]; // series
  number_of_seasons?: number;
  number_of_episodes?: number;
  "watch/providers"?: { results?: Record<string, RawRegion> };
  imdb_id?: string | null; // films only
  external_ids?: { imdb_id?: string | null }; // series need this append
  videos?: { results?: RawVideo[] };
};

// Full record for a film or series plus where it is available in India right now.
export async function fetchTitle(
  mediaType: MediaType,
  tmdbId: number,
): Promise<Omit<Film, "providers_updated_at"> & { details_version: number }> {
  const m = await tmdb<RawDetails>(`/${mediaType}/${tmdbId}`, {
    language: "en-US",
    append_to_response: "watch/providers,videos,external_ids",
  });

  const india = m["watch/providers"]?.results?.IN;
  const providers: ProvidersIn = {
    link: india?.link ?? null,
    stream: toProviders(india?.flatrate, india?.free, india?.ads),
    rent: toProviders(india?.rent),
    buy: toProviders(india?.buy),
  };
  const series = mediaType === "tv";

  return {
    id: `${mediaType}:${m.id}`,
    media_type: mediaType,
    tmdb_id: m.id,
    title: titleOf(m),
    original_title: originalOf(m),
    release_year: yearOf(m),
    original_language: m.original_language,
    genres: m.genres.map((g) => g.name),
    runtime: (series ? m.episode_run_time?.[0] : m.runtime) || null,
    seasons: series ? (m.number_of_seasons ?? null) : null,
    episodes: series ? (m.number_of_episodes ?? null) : null,
    poster_path: m.poster_path,
    backdrop_path: m.backdrop_path,
    tagline: m.tagline || null,
    trailer_key: pickTrailer(m.videos?.results),
    imdb_id: m.imdb_id || m.external_ids?.imdb_id || null,
    details_version: DETAILS_VERSION,
    overview: m.overview || null,
    providers_in: providers,
  };
}
