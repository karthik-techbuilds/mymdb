// How well a title matches what someone typed, so a search for a name puts that name first.
// Lower is better; null means the title doesn't match.
export const EXACT = 1; // this rank or better: they typed this title
const STARTS = 2; // this rank or better: the title starts with what they typed

type Named = { title: string; original_title?: string | null };

// "Spider-Man", "spider man" and "WALL·E" / "wall e" compare equal; so do "Amélie" / "amelie"
// and "The Friend's House" / "friends house". Other scripts keep their vowel signs.
export function normalizeTitle(s: string) {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

const squash = (s: string) => s.replaceAll(" ", "");
const noArticle = (s: string) => s.replace(/^(the|a|an) (?=.)/, "");

function rank(title: string, q: string): number | null {
  const t = normalizeTitle(title);
  if (!t) return null;
  if (t === q || squash(t) === squash(q)) return 0;
  if (noArticle(t) === noArticle(q)) return 1;
  if (t.startsWith(q) || noArticle(t).startsWith(noArticle(q)) || squash(t).startsWith(squash(q))) return 2;
  if (` ${t}`.includes(` ${q}`)) return 3;
  const words = t.split(" ");
  if (q.split(" ").every((w) => words.some((x) => x.startsWith(w)))) return 4;
  return squash(t).includes(squash(q)) ? 5 : null;
}

export function titleRank(film: Named, query: string): number | null {
  const q = normalizeTitle(query);
  if (!q) return null;
  const ranks = [film.title, film.original_title].flatMap((t) => (t ? (rank(t, q) ?? []) : []));
  return ranks.length ? Math.min(...ranks) : null;
}

// What goes above "Fits your description": titles typed exactly, then matches in your groups
// and list, then TMDB titles starting with it ("spider man" -> every Spider-Man). Looser TMDB
// matches only fill up to a few, so a mood like "romance" isn't buried under titles.
const FEW = 5;

export function rankTitles<L extends Named, R extends Named>(mine: L[], others: R[], query: string) {
  const ranked = <T extends Named>(items: T[]) =>
    items
      .flatMap((item) => {
        const r = titleRank(item, query);
        return r === null ? [] : [{ item, rank: r }];
      })
      .sort((a, b) => a.rank - b.rank); // stable: ties keep their order
  const local = ranked(mine).map((x) => ({ ...x, mine: true as const }));
  const top = ranked(others)
    .filter((x, i) => x.rank <= STARTS || i < FEW)
    .map((x) => ({ ...x, mine: false as const }));
  const exact = (x: { rank: number }) => x.rank <= EXACT;
  const shown = new Set<R>(top.map((x) => x.item));
  return {
    titles: [
      ...local.filter(exact),
      ...top.filter(exact),
      ...local.filter((x) => !exact(x)),
      ...top.filter((x) => !exact(x)),
    ],
    rest: others.filter((o) => !shown.has(o)),
  };
}
