export type Provider = { name: string; logo: string | null };

export type ProvidersIn = {
  link: string | null;
  stream: Provider[];
  rent: Provider[];
  buy: Provider[];
};

export type Film = {
  tmdb_id: number;
  title: string;
  original_title: string | null;
  release_year: number | null;
  original_language: string | null;
  genres: string[];
  runtime: number | null;
  poster_path: string | null;
  backdrop_path: string | null;
  tagline: string | null;
  trailer_key: string | null;
  overview: string | null;
  providers_in: ProvidersIn | null;
  providers_updated_at: string | null;
};

export type SearchResult = {
  tmdb_id: number;
  title: string;
  original_title: string;
  release_year: number | null;
  original_language: string;
  poster_path: string | null;
};

export type Group = { id: string; name: string; invite_code: string };

export type FilmStatus = "watchlist" | "watched" | "dismissed";
