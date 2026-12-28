"use client";

/* eslint-disable @next/next/no-img-element -- TMDB serves sized images */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bookmark, Dices, RotateCcw, Search, SlidersHorizontal, Sparkles, Timer, Tv } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { backdropUrl, posterUrl } from "@/lib/format";
import { useLibrary, type LibRec } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Film } from "@/lib/types";
import { Avatar } from "@/components/Avatar";
import { FilmSheet } from "@/components/FilmSheet";
import { InstallHint } from "@/components/InstallHint";
import { NameForm } from "@/components/NameForm";
import { NotificationNudge } from "@/components/NotificationNudge";
import { Poster } from "@/components/Poster";

// The headline follows the clock: what you'd actually be deciding right now.
function moment(d = new Date()) {
  const h = d.getHours();
  const day = d.getDay(); // 0 Sun … 6 Sat
  if (h < 4 || h >= 23) return { hello: "Still up", lead: "One more before", accent: "bed?" };
  if (day === 5 && h >= 17) return { hello: "Happy Friday", lead: "What's on for the", accent: "weekend?" };
  if ((day === 6 || day === 0) && h < 17) return { hello: "Happy weekend", lead: "What's on for the", accent: "weekend?" };
  if (h < 12) return { hello: "Good morning", lead: "What's for", accent: "later?" };
  if (h < 17) return { hello: "Good afternoon", lead: "What's for", accent: "tonight?" };
  return { hello: "Good evening", lead: "What are we watching", accent: "tonight?" };
}

const SHORTCUTS = [
  { mode: "quick", label: "Quick film", Icon: Timer },
  { mode: "series", label: "A series", Icon: Tv },
  { mode: "rewatch", label: "Rewatch a favourite", Icon: RotateCcw },
  { mode: "list", label: "From my list", Icon: Bookmark },
] as const;

type Open = { film: Film; recs: LibRec[]; start?: "rate" };

export default function HomePage() {
  const { me, loading, reload: reloadMe } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine, list, reload } = useLibrary();
  const [groupCount, setGroupCount] = useState<number | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [now] = useState(() => moment());
  // Friends who finished a recommended title and loved it (RLS shows only shared-group verdicts).
  const [loves, setLoves] = useState<{ user_id: string; title_id: string }[]>([]);

  useEffect(() => {
    supabase
      .from("groups")
      .select("id", { count: "exact", head: true })
      .then(({ count }) => setGroupCount(count ?? 0));
  }, [supabase]);

  useEffect(() => {
    const ids = (films ?? []).map((f) => f.film.id);
    if (!me || !ids.length) return;
    supabase
      .from("user_films")
      .select("user_id, title_id")
      .in("title_id", ids)
      .neq("user_id", me.id)
      .eq("status", "watched")
      .eq("reaction", 1)
      .then(({ data }) => setLoves(data ?? []));
  }, [films, me, supabase]);

  const recsFor = useMemo(() => {
    const m = new Map((films ?? []).map((f) => [f.film.id, f.recs]));
    return (id: string) => m.get(id) ?? [];
  }, [films]);

  const { watching, toWatch, fresh, favourites, can } = useMemo(() => {
    const done = (id: string) => ["watched", "dismissed"].includes(mine.get(id)?.status ?? "");
    // Newest recommendation by someone else, per title you haven't seen.
    const fresh = (films ?? [])
      .filter((f) => !done(f.film.id))
      .map((f) => ({ ...f, rec: f.recs.find((r) => r.recommended_by !== me?.id) }))
      .filter((f): f is typeof f & { rec: LibRec } => !!f.rec)
      .sort((a, b) => b.rec.created_at.localeCompare(a.rec.created_at))
      .slice(0, 10);
    // Two or more friends recommended it, vouched for it or finished it and loved it; you haven't seen it.
    const favourites = (films ?? [])
      .map((f) => {
        const people = new Set(f.recs.map((r) => r.recommended_by));
        for (const l of loves) if (l.title_id === f.film.id) people.add(l.user_id);
        people.delete(me?.id ?? "");
        return { ...f, people: people.size };
      })
      .filter((f) => f.people >= 2 && !done(f.film.id))
      .sort((a, b) => b.people - a.people || b.latest.localeCompare(a.latest))
      .slice(0, 10);
    const watching = (list ?? []).filter((e) => e.status === "watching");
    const toWatch = (list ?? []).filter((e) => e.status === "watchlist");
    // Only offer shortcuts that would find something (roughly what pick_film would consider).
    const pickable = [
      ...(films ?? []).filter((f) => !done(f.film.id) && mine.get(f.film.id)?.status !== "watching").map((f) => f.film),
      ...toWatch.map((e) => e.film),
    ];
    const can = {
      quick: pickable.some((f) => f.media_type === "movie" && !!f.runtime && f.runtime <= 120),
      series: pickable.some((f) => f.media_type === "tv"),
      rewatch: (list ?? []).some((e) => e.status === "watched" && e.reaction !== -1),
      list: toWatch.length > 0,
    };
    return { watching, toWatch, fresh, favourites, can };
  }, [films, mine, list, loves, me?.id]);

  if (loading || films === null || list === null || groupCount === null) {
    return <div className="mx-auto mt-24 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />;
  }

  if (me && !me.display_name) {
    return (
      <section className="animate-rise pt-16">
        <p className="eyebrow">Welcome to MyMDb</p>
        <h1 className="display mt-2 text-[44px] leading-[1.02]">What should friends call you?</h1>
        <p className="mt-3 mb-8 text-muted">Your name appears next to what you recommend.</p>
        <NameForm userId={me.id} onSaved={reloadMe} />
      </section>
    );
  }

  const searchBar = (
    <Link
      href="/search"
      className="mt-6 flex h-[50px] items-center gap-2.5 rounded-2xl border border-line bg-surface px-4 text-[15px] text-faint transition hover:text-muted"
    >
      <Search className="h-[18px] w-[18px]" /> Find a film or series
    </Link>
  );

  // Brand new: nothing to pick from yet.
  if (groupCount === 0 && list.length === 0) {
    return (
      <section className="animate-rise pt-10">
        <InstallHint />
        <p className="eyebrow">Hi {me?.display_name}</p>
        <h1 className="display mt-2 text-[44px] leading-[1.02]">
          Give MyMDb something <span className="text-accent italic">to pick from.</span>
        </h1>
        <p className="mt-4 text-muted">
          Add films you&apos;ve been meaning to watch, or join a group to get your friends&apos; must-watch films.
        </p>
        {searchBar}
        <div className="mt-4 grid gap-2">
          <Link href="/groups" className="btn-primary w-full">
            Start or join a group
          </Link>
          <Link href="/me/add" className="btn-ghost w-full">
            Add films to my list
          </Link>
        </div>
      </section>
    );
  }

  const openFilm = (film: Film, start?: "rate") => setOpen({ film, recs: recsFor(film.id), start });

  return (
    <section>
      <InstallHint />
      {groupCount > 0 && <NotificationNudge />}
      <div className="flex items-center justify-between gap-3">
        <p className="eyebrow">
          {now.hello}, {me?.display_name}
        </p>
        {me && (
          <Link href="/you" aria-label="You" className="shrink-0">
            <Avatar name={me.display_name} seed={me.id} size={36} />
          </Link>
        )}
      </div>
      <h1 className="display mt-1 text-[42px] leading-[1.02]">
        {now.lead} <span className="text-accent italic">{now.accent}</span>
      </h1>

      {searchBar}

      {/* Can't decide? */}
      <div className="card mt-5 p-[18px]">
        <div className="flex items-baseline justify-between">
          <h2 className="display text-[28px]">Can&apos;t decide?</h2>
          <span className="text-xs text-faint">Pick at random, or just ask</span>
        </div>

        {/* Two equal ways in: a random pick, or the AI chat that picks with you. */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <Link
            href="/pick?mode=surprise"
            className="flex min-h-[132px] flex-col justify-between rounded-[20px] bg-linear-to-b from-accent to-accent-2 p-4 text-accent-ink shadow-[0_8px_30px_-8px_rgb(242_181_68/0.55)] transition active:scale-[0.98]"
          >
            <Dices className="h-7 w-7" />
            <span>
              <span className="block text-[17px] font-semibold">Surprise me</span>
              <span className="mt-0.5 block text-[13px] leading-snug opacity-75">One tap, one title</span>
            </span>
          </Link>
          <Link
            href="/plan"
            // The glow is a gradient, not a blurred element: Safari doesn't clip blurred children
            // to rounded corners and showed a dark square past the border.
            className="relative flex min-h-[132px] flex-col justify-between rounded-[20px] border border-accent/50 bg-surface-2 bg-[radial-gradient(circle_at_88%_0%,rgb(242_181_68/0.22),transparent_62%)] p-4 transition hover:border-accent active:scale-[0.98]"
          >
            <span className="relative flex items-center justify-between">
              <Sparkles className="h-7 w-7 text-accent" />
              <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-accent">
                AI
              </span>
            </span>
            <span className="relative">
              <span className="block text-[17px] font-semibold">Ask MyMDb</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted">Say what you&apos;re in the mood for</span>
            </span>
          </Link>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          {SHORTCUTS.filter((x) => can[x.mode]).map(({ mode, label, Icon }) => (
            <Link
              key={mode}
              href={`/pick?mode=${mode}`}
              className="flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-surface-2/70 px-3.5 text-sm font-medium transition hover:bg-surface-3 active:scale-[0.98]"
            >
              <Icon className="h-[18px] w-[18px] shrink-0 text-accent" /> {label}
            </Link>
          ))}
        </div>
        <Link
          href="/pick?mode=more"
          className="mt-2 flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-muted hover:text-text"
        >
          <SlidersHorizontal className="h-4 w-4" /> Mood, language, length and more
        </Link>
      </div>

      {watching.length > 0 && (
        <Row title="Continue watching" aside={`${watching.length} on the go`}>
          {watching.map((e) => {
            const img = backdropUrl(e.film.backdrop_path) ?? posterUrl(e.film.poster_path);
            return (
              <div key={e.film.id} className="w-[264px] shrink-0 overflow-hidden rounded-[18px] border border-line bg-surface">
                <button className="relative block h-28 w-full bg-surface-2" onClick={() => openFilm(e.film)} aria-label={e.film.title}>
                  {img && <img src={img} alt="" className="h-full w-full object-cover opacity-80" loading="lazy" />}
                  {e.film.media_type === "tv" && (
                    <span className="absolute bottom-2.5 left-3 rounded bg-black/70 px-1.5 py-px text-[10px] font-semibold tracking-wider text-accent">
                      SERIES
                    </span>
                  )}
                </button>
                <div className="flex items-center gap-2.5 p-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => openFilm(e.film)}>
                    <p className="truncate text-[15px] font-semibold">{e.film.title}</p>
                    <p className="truncate text-xs text-faint">
                      {e.film.media_type === "tv" && e.film.seasons
                        ? `${e.film.seasons} season${e.film.seasons === 1 ? "" : "s"}`
                        : (e.film.release_year ?? "")}
                    </p>
                  </button>
                  <button
                    className="min-h-10 shrink-0 rounded-xl border border-accent/45 px-3 text-[13px] font-semibold text-accent"
                    onClick={() => openFilm(e.film, "rate")}
                  >
                    Finished?
                  </button>
                </div>
              </div>
            );
          })}
        </Row>
      )}

      {fresh.length > 0 && (
        <Row title="New from your groups" href="/library?view=recent" link="See all">
          {fresh.map(({ film, rec }) => (
            <button key={film.id} className="w-[132px] shrink-0 text-left" onClick={() => openFilm(film)}>
              <Poster path={film.poster_path} title={film.title} />
              <span className="mt-2 flex items-center gap-1.5">
                <Avatar name={rec.profiles?.display_name} seed={rec.recommended_by} size={20} />
                <span className="truncate text-xs text-muted">{rec.profiles?.display_name ?? "Someone"}</span>
              </span>
              {rec.note ? (
                <span className="display mt-1 line-clamp-3 block text-[15px] leading-tight text-text/85 italic">
                  &ldquo;{rec.note}&rdquo;
                </span>
              ) : (
                <span className="mt-1 line-clamp-1 block text-[13px] font-medium">{film.title}</span>
              )}
              {film.providers_in?.stream?.[0] && (
                <span className="mt-1 line-clamp-1 block text-[11px] text-accent/90">On {film.providers_in.stream[0].name}</span>
              )}
            </button>
          ))}
        </Row>
      )}

      {favourites.length > 0 && (
        <Row title="Friends' favourites" sub="Recommended or loved by two or more friends, not seen by you">
          {favourites.map(({ film, people }) => (
            <button key={film.id} className="w-[116px] shrink-0 text-left" onClick={() => openFilm(film)}>
              <div className="relative">
                <Poster path={film.poster_path} title={film.title} />
                <span className="absolute top-1.5 left-1.5 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-accent backdrop-blur">
                  {people} friends
                </span>
              </div>
              <p className="mt-1.5 line-clamp-1 text-[13px] font-medium">{film.title}</p>
            </button>
          ))}
        </Row>
      )}

      {toWatch.length > 0 && (
        <Row
          title="On your list"
          href="/library?mode=mine&tab=watchlist"
          link={toWatch.length > 8 ? `See all ${toWatch.length}` : "See all"}
        >
          {toWatch.slice(0, 12).map((e) => (
            <button key={e.film.id} className="w-24 shrink-0 text-left" onClick={() => openFilm(e.film)}>
              <Poster path={e.film.poster_path} title={e.film.title} size="w185" />
            </button>
          ))}
        </Row>
      )}

      {fresh.length === 0 && favourites.length === 0 && toWatch.length === 0 && watching.length === 0 && (
        <p className="mt-10 text-center text-sm text-muted">
          Nothing new right now. <Link href="/search" className="text-accent">Find something</Link> to add, or ask your
          groups to recommend more.
        </p>
      )}

      {open && me && (
        <FilmSheet
          film={open.film}
          recs={open.recs}
          mine={mine.get(open.film.id)}
          meId={me.id}
          start={open.start}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
    </section>
  );
}

function Row({
  title,
  aside,
  sub,
  href,
  link,
  children,
}: {
  title: string;
  aside?: string;
  sub?: string;
  href?: string;
  link?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-8 animate-rise">
      <div className="flex items-baseline justify-between">
        <h2 className="display text-[26px]">{title}</h2>
        {href ? (
          <Link href={href} className="flex min-h-11 items-center text-[13px] text-accent">
            {link}
          </Link>
        ) : (
          aside && <span className="text-xs text-faint">{aside}</span>
        )}
      </div>
      {sub && <p className="-mt-0.5 mb-3 text-[13px] text-faint">{sub}</p>}
      <div className={`no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 ${sub ? "" : "mt-2.5"}`}>{children}</div>
    </section>
  );
}
