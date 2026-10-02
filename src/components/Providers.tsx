/* eslint-disable @next/next/no-img-element */
"use client";

import { useState } from "react";
import { Loader2, RefreshCw, Tv } from "lucide-react";
import { logoUrl, timeAgo } from "@/lib/format";
import type { Film, Provider, ProvidersIn } from "@/lib/types";

// TMDB lists ad-supported tiers separately ("Amazon Prime Video with Ads"); show the service once.
function dedupe(list: Provider[]) {
  const names = new Set(list.map((p) => p.name));
  return list.filter((p) => !(p.name.endsWith(" with Ads") && names.has(p.name.slice(0, -" with Ads".length))));
}

function Row({ label, list: raw }: { label: string; list: Provider[] }) {
  const list = dedupe(raw);
  if (!list.length) return null;
  return (
    <div>
      <p className="eyebrow mb-2">{label}</p>
      <div className="flex flex-wrap gap-2">
        {list.map((p) => (
          <span key={p.name} className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-3 pl-1.5 text-sm">
            {p.logo && <img src={logoUrl(p.logo)!} alt="" className="h-6 w-6 rounded-md" />}
            {p.name}
          </span>
        ))}
      </div>
    </div>
  );
}

const updatedLabel = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString() ? "today" : timeAgo(iso).toLowerCase();

// Where to watch in India. TMDB's terms require crediting JustWatch for this data.
// Pass `film` and `onUpdated` to show when it was checked and a Refresh link.
export function Providers({
  providers,
  film,
  onUpdated,
}: {
  providers: ProvidersIn | null;
  film?: Pick<Film, "id" | "providers_updated_at">;
  onUpdated?: (film: Film) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    if (!film || !onUpdated) return;
    setRefreshing(true);
    const res = await fetch("/api/films", { method: "POST", body: JSON.stringify({ titleId: film.id, force: true }) })
      .then((r) => r.json())
      .catch(() => ({}));
    setRefreshing(false);
    if (res.film) onUpdated(res.film);
  }
  const has = providers && (providers.stream.length || providers.rent.length || providers.buy.length);
  return (
    <div className="space-y-3">
      {has ? (
        <>
          <Row label="Stream in India" list={providers.stream} />
          {!providers.stream.length && <Row label="Rent in India" list={providers.rent} />}
          {!providers.stream.length && !providers.rent.length && <Row label="Buy in India" list={providers.buy} />}
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Tv className="h-4 w-4" /> Not streaming in India right now.
        </p>
      )}
      <p className="flex flex-wrap items-center gap-x-1 text-[11px] text-faint">
        {film?.providers_updated_at && <span>Updated {updatedLabel(film.providers_updated_at)} ·</span>}
        {film && onUpdated && (
          <button className="inline-flex items-center gap-1 text-accent" onClick={refresh} disabled={refreshing}>
            {refreshing ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Refresh
          </button>
        )}
        {film && onUpdated && <span>·</span>}
        <span>Availability via</span>{" "}
        {providers?.link ? (
          <a href={providers.link} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            JustWatch
          </a>
        ) : (
          "JustWatch"
        )}
      </p>
    </div>
  );
}
