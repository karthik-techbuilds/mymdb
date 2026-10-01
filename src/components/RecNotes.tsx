import { Avatar } from "./Avatar";
import { MoodTags } from "./MoodPicker";

type Note = {
  id?: string;
  note: string | null;
  moods?: string[];
  recommended_by?: string;
  profiles: { display_name: string | null } | null;
  groups: { name: string } | null;
};

// Who recommended a film, in which group, and why.
export function RecNotes({ recs, meId }: { recs: Note[]; meId?: string }) {
  return (
    <ul className="space-y-3">
      {recs.map((r, i) => {
        const name = r.recommended_by === meId ? "You" : (r.profiles?.display_name ?? "Someone");
        return (
          <li key={r.id ?? i} className="flex gap-3">
            <Avatar name={r.profiles?.display_name} seed={r.recommended_by ?? name} size={32} />
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-semibold">{name}</span>
                <span className="text-faint"> · {r.groups?.name}</span>
              </p>
              {r.note && <p className="display mt-0.5 text-[19px] leading-snug text-text/90 italic">“{r.note}”</p>}
              <MoodTags moods={r.moods} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
