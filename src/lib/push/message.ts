// What a notification says and where a tap goes. sw.js displays it.

export type NotificationRow = {
  id: string;
  user_id: string;
  actor_id: string;
  kind: "recommendation" | "verdict";
  title_ids: string[];
  note: string | null;
  reaction: -1 | 1 | null;
};

export type PushMessage = { title: string; body?: string; url: string; tag: string };

const LISTED = 3;

export function pushMessage(n: NotificationRow, actor: string | null, titles: Map<string, string>): PushMessage {
  const who = actor ?? "A friend";
  const names = n.title_ids.map((id) => titles.get(id)).filter((t): t is string => !!t);
  const name = names[0] ?? "a title";
  const one = `/library?view=recent&title=${encodeURIComponent(n.title_ids[0])}`;

  if (n.kind === "verdict") {
    return {
      title: `${who} watched ${name} ${n.reaction === 1 ? "👍" : "👎"}`,
      body: "You recommended it.",
      url: one,
      tag: n.id,
    };
  }
  if (n.title_ids.length > 1) {
    const more = names.length - LISTED;
    return {
      title: `${who} recommended ${n.title_ids.length} titles`,
      body: names.slice(0, LISTED).join(", ") + (more > 0 ? ` and ${more} more` : ""),
      url: "/library?view=recent",
      tag: n.id,
    };
  }
  return { title: `${who} recommended ${name}`, body: n.note ? `“${n.note}”` : undefined, url: one, tag: n.id };
}

// What's actually sent. iPhones (iOS 18.4+) read `web_push` + `notification` and open
// `navigate` themselves on a tap, without sw.js ("Declarative Web Push"). Everything else
// hands the same JSON to sw.js, which reads the top-level fields.
export function pushPayload(m: PushMessage, origin: string) {
  const { title, body, tag } = m;
  const navigate = new URL(m.url, origin).href;
  return JSON.stringify({
    ...m,
    web_push: 8030,
    notification: { title, body, tag, navigate, icon: new URL("/icons/icon-192.png", origin).href, data: { url: m.url } },
  });
}

// Endpoints come from browsers, and the server POSTs to them, so only real push services:
// Chrome/Android, Safari/iPhone, Firefox, Edge.
export function isPushService(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    (url.hostname === "fcm.googleapis.com" ||
      [".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com"].some((h) => url.hostname.endsWith(h)))
  );
}
