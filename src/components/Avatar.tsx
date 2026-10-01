import { initials } from "@/lib/format";

// Warm, distinct tints so group-mates are easy to tell apart.
const TINTS = ["#f2b544", "#e8873a", "#7bd197", "#7fb4ec", "#d18be0", "#ec7c6e", "#9fd3c7"];

function tint(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

export function Avatar({ name, seed, size = 28 }: { name: string | null | undefined; seed: string; size?: number }) {
  const color = tint(seed);
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold ring-2 ring-bg"
      style={{ width: size, height: size, fontSize: size * 0.38, background: `${color}26`, color }}
      title={name ?? undefined}
    >
      {initials(name)}
    </span>
  );
}
