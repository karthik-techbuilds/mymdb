/* eslint-disable @next/next/no-img-element */
import { Tv } from "lucide-react";
import { logoUrl } from "@/lib/format";
import type { Provider, ProvidersIn } from "@/lib/types";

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

// Where to watch in India. TMDB's terms require crediting JustWatch for this data.
export function Providers({ providers }: { providers: ProvidersIn | null }) {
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
      <p className="text-[10px] text-faint">
        Availability via{" "}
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
