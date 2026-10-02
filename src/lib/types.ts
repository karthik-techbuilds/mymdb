export type Provider = { name: string; logo: string | null };

export type ProvidersIn = {
  link: string | null;
  stream: Provider[];
  rent: Provider[];
  buy: Provider[];
};

export type MediaType = "movie" | "tv";

// A film or a series. `id` is "movie:<tmdb id>" or "tv:<tmdb id>".
export type Film = {
  id: string;
  media_type: MediaType;
  tmdb_id: number;
  title: string;
  original_title: string | null;
  release_year: number | null;
  original_language: string | null;
  genres: string[];
  runtime: number | null; // minutes; typical episode length for series
  seasons: number | null;
  episodes: number | null;
  poster_path: string | null;
  backdrop_path: string | null;
  tagline: string | null;
  trailer_key: string | null;
  imdb_id: string | null;
  overview: string | null;
  providers_in: ProvidersIn | null;
  providers_updated_at: string | null;
};

export type SearchResult = {
  id: string;
  media_type: MediaType;
  tmdb_id: number;
  title: string;
  original_title: string;
  release_year: number | null;
  original_language: string;
  poster_path: string | null;
};

export type Group = { id: string; name: string; invite_code: string };

export type FilmStatus = "watchlist" | "watching" | "watched" | "dismissed";

export const TITLE_ID_RE = /^(movie|tv):(\d+)$/;
