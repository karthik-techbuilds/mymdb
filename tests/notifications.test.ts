// Who gets notified, and what it says (migration 0013, src/lib/push/message.ts).
//
//   createdb mymdb_test && TEST_DB_URL=postgresql://localhost/mymdb_test npm run test:notifications
//
// Needs an EMPTY local database (Postgres with pgvector): it loads tests/supabase-stub.sql
// and every migration, then acts as signed-in people under row-level security.

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { isPushService, pushMessage, pushPayload, type NotificationRow } from "../src/lib/push/message";

let failures = 0;
const check = (ok: unknown, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures += 1;
};

// ---- wording
const row = (n: Partial<NotificationRow>): NotificationRow => ({
  id: "n1", user_id: "u", actor_id: "a", kind: "recommendation", title_ids: ["movie:1"], note: null, reaction: null, ...n,
});
const names = new Map([1, 2, 3, 4, 5].map((i) => [`movie:${i}`, `Film ${i}`]));
const single = pushMessage(row({ note: "Trust me" }), "Asha", names);
check(single.title === "Asha recommended Film 1" && single.body === "“Trust me”", "one title: name and note");
check(single.url === "/library?view=recent&title=movie%3A1", "a tap opens that title");
const sent = JSON.parse(pushPayload(single, "https://app.test"));
check(
  sent.web_push === 8030 && sent.notification.title === single.title && sent.notification.navigate === `https://app.test${single.url}`,
  "iPhones get a full address to open themselves",
);
check(sent.title === single.title && sent.body === single.body && sent.url === single.url && sent.tag === single.tag, "sw.js still finds its fields");
const many = pushMessage(row({ title_ids: [...names.keys()] }), "Asha", names);
check(many.title === "Asha recommended 5 titles" && many.body === "Film 1, Film 2, Film 3 and 2 more", "several titles: one summary");
check(pushMessage(row({ kind: "verdict", reaction: -1 }), null, names).title === "A friend watched Film 1 👎", "verdict, no name set");
check(isPushService("https://fcm.googleapis.com/fcm/send/x") && isPushService("https://web.push.apple.com/x"), "real push services pass");
check(
  !["https://localhost/x", "https://evil.com/.push.apple.com", "https://evilpush.apple.com.evil.com/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8080/x", "nope"].some(isPushService),
  "other addresses are refused",
);

// ---- triggers
const { TEST_DB_URL } = process.env;
if (!TEST_DB_URL) {
  console.log("skipped the database part: set TEST_DB_URL (an empty local database)");
  process.exit(failures ? 1 : 0);
}
if (/supabase\.(co|com)/.test(TEST_DB_URL)) throw new Error("TEST_DB_URL must be a local throwaway database");

async function main() {
  const db = new pg.Client({ connectionString: TEST_DB_URL });
  await db.connect();
  await db.query(fs.readFileSync("tests/supabase-stub.sql", "utf8"));
  const dir = "supabase/migrations";
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    // pg_net isn't available outside Supabase; the stub stands in.
    await db.query(fs.readFileSync(path.join(dir, f), "utf8").replace(/^create extension if not exists pg_net.*$/m, ""));
  }

  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [asha, ravi, meera, stranger] = [1, 2, 3, 4].map(id);
  const [g1, g2] = [11, 12].map(id);
  for (const u of [asha, ravi, meera, stranger]) await db.query("insert into auth.users values ($1)", [u]);
  for (let i = 1; i <= 12; i++) await db.query("insert into films (id, media_type, tmdb_id, title) values ($1, 'movie', $2, $3)", [`movie:${i}`, i, `Film ${i}`]);
  await db.query("insert into groups (id, name) values ($1, 'One'), ($2, 'Two')", [g1, g2]);
  for (const [g, u] of [[g1, asha], [g1, ravi], [g2, asha], [g2, ravi], [g2, meera]]) await db.query("insert into group_members (group_id, user_id) values ($1, $2)", [g, u]);

  // Run as a signed-in person, the way PostgREST does.
  async function as(user: string, sql: string, args: unknown[] = []) {
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
      await db.query("set local role authenticated");
      const r = await db.query(sql, args);
      await db.query("commit");
      return r;
    } catch (e) {
      await db.query("rollback");
      throw e;
    }
  }
  const refused = (p: Promise<unknown>) => p.then(() => false, () => true);
  const device = (u: string, name: string, recs = true, verdicts = true) =>
    as(u, "select save_push_subscription($1, 'k', 'a', $2, $3)", [`https://fcm.googleapis.com/${name}`, recs, verdicts]);
  const recommend = (u: string, rows: [string, number, string?][]) =>
    as(
      u,
      `insert into recommendations (group_id, title_id, recommended_by, note) values ${rows.map((_, i) => `($${i * 3 + 2}, $${i * 3 + 3}, $1, $${i * 3 + 4})`).join(", ")}`,
      [u, ...rows.flatMap(([g, t, note]) => [g, `movie:${t}`, note ?? null])],
    );
  const rate = (u: string, t: number, status: string, reaction: number | null) =>
    as(
      u,
      `insert into user_films (user_id, title_id, status, reaction) values ($1, $2, $3, $4)
       on conflict (user_id, title_id) do update set status = excluded.status, reaction = excluded.reaction, updated_at = now()`,
      [u, `movie:${t}`, status, reaction],
    );
  // Everything queued since last time; also checks the app was asked to send exactly those.
  async function fresh() {
    const { rows } = await db.query("select * from notifications where sent_at is null order by user_id");
    const { rows: calls } = await db.query("select * from net.calls");
    const asked = calls.flatMap((c) => c.body.ids).sort();
    if (JSON.stringify(asked) !== JSON.stringify(rows.map((r) => r.id).sort())) check(false, "ids sent to the app match the queue");
    if (calls.some((c) => c.url !== "https://app.test/api/push/send")) check(false, "the right address was called");
    await db.query("update notifications set sent_at = now(); ");
    await db.query("truncate net.calls");
    return rows;
  }

  await db.query("insert into vault.decrypted_secrets values ('app_url', 'https://app.test/')");

  await recommend(asha, [[g1, 1]]);
  check((await fresh()).length === 0, "nobody is notified before turning it on");

  await device(ravi, "ravi");
  await device(asha, "asha");
  await device(meera, "meera", false, true);

  await recommend(asha, [[g1, 2, "for group one"], [g2, 2]]);
  let got = await fresh();
  check(got.length === 1 && got[0].user_id === ravi && got[0].note === "for group one", "two shared groups: one notification, with the note; Meera has these off");

  await device(meera, "meera", true, true);
  await recommend(asha, [[g1, 3, "secret to group one"], [g2, 3]]);
  got = await fresh();
  check(got.length === 2 && got.find((n) => n.user_id === meera)?.note === null, "a note never reaches someone outside its group");

  await recommend(asha, [[g1, 4], [g1, 5], [g1, 6]]);
  got = await fresh();
  check(got.length === 1 && got[0].title_ids.length === 3 && got[0].note === null, "three titles at once: one notification");

  await as(asha, "delete from recommendations where title_id = 'movie:4'");
  await recommend(asha, [[g1, 4]]);
  check((await fresh()).length === 0, "removing and re-adding isn't announced again");

  await rate(ravi, 7, "watched", null);
  await recommend(asha, [[g1, 7]]);
  check((await fresh()).length === 0, "not for a title you've already seen");

  await rate(ravi, 2, "watchlist", null);
  await rate(ravi, 2, "watching", null);
  await rate(ravi, 3, "dismissed", null);
  await rate(ravi, 5, "watched", null);
  check((await fresh()).length === 0, "private list changes and unrated ticks stay quiet");
  await rate(ravi, 5, "watched", 1);
  got = await fresh();
  check(got.length === 1 && got[0].user_id === asha && got[0].reaction === 1, "a rating after a tick reaches the recommender");
  await rate(ravi, 2, "watched", -1);
  got = await fresh();
  check(got.length === 1 && got[0].kind === "verdict" && got[0].reaction === -1, "finishing and rating reaches the recommender");
  await rate(ravi, 2, "watched", 1);
  await rate(ravi, 2, "watchlist", null);
  await rate(ravi, 2, "watched", 1);
  check((await fresh()).length === 0, "changing or repeating a rating isn't news");

  await rate(meera, 6, "watched", 1);
  check((await fresh()).length === 0, "no verdict from someone the title wasn't shared with");

  await recommend(asha, [[g2, 8]]);
  await recommend(ravi, [[g2, 8]]);
  await fresh();
  await rate(ravi, 8, "watched", 1);
  check((await fresh()).length === 0, "no verdict from someone who recommended it too");
  await rate(meera, 8, "watched", 1);
  check((await fresh()).length === 2, "everyone who recommended it hears the verdict");

  // Devices
  await device(stranger, "asha");
  const { rows: moved } = await db.query("select user_id from push_subscriptions where endpoint like '%/asha'");
  check(moved.length === 1 && moved[0].user_id === stranger, "a shared phone moves to whoever turned it on last");
  check((await as(ravi, "select * from push_subscriptions")).rowCount === 1, "you see only your own devices");
  check((await as(ravi, "delete from push_subscriptions where endpoint like '%/meera'")).rowCount === 0, "you can't remove someone else's");
  check((await as(ravi, "select * from notifications")).rowCount === 0, "the queue isn't readable by people");
  check(await refused(as(ravi, "select send_notifications('{}')")), "people can't trigger a send in the database");
  check(await refused(as(ravi, "select save_push_subscription('http://x', 'k', 'a', true, true)")), "only https endpoints are stored");

  // Trouble must never block the person recommending or rating.
  await db.query("alter function net.http_post rename to gone");
  await recommend(asha, [[g1, 9]]);
  await rate(meera, 3, "watched", 1);
  const { rowCount: saved } = await db.query("select from recommendations where title_id = 'movie:9'");
  check(saved === 1 && (await db.query("select from user_films where user_id = $1 and title_id = 'movie:3'", [meera])).rowCount === 1, "recommending and rating still work if sending breaks");
  await db.query("alter function net.gone rename to http_post");
  await db.query("truncate vault.decrypted_secrets");
  await recommend(asha, [[g1, 10]]);
  check((await db.query("select from net.calls")).rowCount === 0, "no app address set: nothing is sent, nothing breaks");

  await db.end();
}

main().then(
  () => {
    console.log(failures ? `${failures} failed` : "all passed");
    process.exit(failures ? 1 : 0);
  },
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
