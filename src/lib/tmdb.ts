import "server-only";
import type { Film, Provider, ProvidersIn, SearchResult } from "./types";

// Bump when fetchFilm starts storing something new; older cached rows refetch once.
export const DETAILS_VERSION = 1;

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

type RawMovie = {
  id: number;
  title: string;
  original_title: string;
  release_date?: string;
  original_language: string;
  poster_path: string | null;
};

const year = (date?: string) => (date ? Number(date.slice(0, 4)) || null : null);

export async function searchMovies(query: string): Promise<SearchResult[]> {
  const data = await tmdb<{ results: RawMovie[] }>("/search/movie", {
    query,
    include_adult: "false",
    language: "en-US",
    page: "1",
  });
  return data.results.slice(0, 12).map((m) => ({
    tmdb_id: m.id,
    title: m.title,
    original_title: m.original_title,
    release_year: year(m.release_date),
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

// Full film record plus where it is available in India right now.
export async function fetchFilm(
  tmdbId: number,
): Promise<Omit<Film, "providers_updated_at"> & { details_version: number }> {
  const m = await tmdb<
    RawMovie & {
      genres: { name: string }[];
      runtime: number | null;
      overview: string;
      backdrop_path: string | null;
      tagline: string;
      "watch/providers"?: { results?: Record<string, RawRegion> };
      videos?: { results?: RawVideo[] };
    }
  >(`/movie/${tmdbId}`, { language: "en-US", append_to_response: "watch/providers,videos" });

  const india = m["watch/providers"]?.results?.IN;
  const providers: ProvidersIn = {
    link: india?.link ?? null,
    stream: toProviders(india?.flatrate, india?.free, india?.ads),
    rent: toProviders(india?.rent),
    buy: toProviders(india?.buy),
  };

  return {
    tmdb_id: m.id,
    title: m.title,
    original_title: m.original_title,
    release_year: year(m.release_date),
    original_language: m.original_language,
    genres: m.genres.map((g) => g.name),
    runtime: m.runtime || null,
    poster_path: m.poster_path,
    backdrop_path: m.backdrop_path,
    tagline: m.tagline || null,
    trailer_key: pickTrailer(m.videos?.results),
    details_version: DETAILS_VERSION,
    overview: m.overview || null,
    providers_in: providers,
  };
}
