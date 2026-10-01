const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

export function languageName(code: string | null | undefined): string {
  if (!code) return "Unknown";
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export function posterUrl(path: string | null | undefined, size: "w185" | "w342" | "w500" = "w342") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

export function backdropUrl(path: string | null | undefined, size: "w780" | "w1280" = "w780") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? "?").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function logoUrl(path: string | null | undefined) {
  return path ? `https://image.tmdb.org/t/p/w92${path}` : null;
}

export function formatRuntime(mins: number | null | undefined) {
  if (!mins) return null;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
