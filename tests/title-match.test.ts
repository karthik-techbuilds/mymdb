// Search order: npm run test:titles
import assert from "node:assert/strict";
import { rankTitles, titleRank } from "../src/lib/titleMatch";

const t = (title: string, original_title: string = title) => ({ title, original_title });
const order = (mine: string[], others: string[], q: string) =>
  rankTitles(mine.map((x) => t(x)), others.map((x) => t(x)), q).titles.map((x) => x.item.title);

// The same title however it's typed
for (const [title, q] of [
  ["Spider-Man", "spider man"],
  ["Spider-Man", "spiderman"],
  ["WALL·E", "wall e"],
  ["Amélie", "amelie"],
  ["Where Is The Friend's House?", "where is the friends house"],
  ["Where Is The Friend’s House?", "where is the friend's house"],
  ["Fast & Furious", "fast and furious"],
]) assert.equal(titleRank(t(title), q), 0, `${q} -> ${title}`);
assert.equal(titleRank(t("The Notebook"), "notebook"), 1);
assert.equal(titleRank(t("Premalu", "പ്രേമലു"), "പ്രേമലു"), 0);
assert.equal(titleRank(t("Interstellar"), "inters"), 2);
assert.equal(titleRank(t("Avengers"), "vengers"), 5);
assert.equal(titleRank(t("Little Forest"), "slow quiet romance"), null);
assert.equal(titleRank(t("Drive"), "?!"), null);

// The exact title beats partial matches, even ones in your own list, and TMDB's order
assert.deepEqual(order(["Drive My Car"], ["Sex Drive", "Drive", "Mulholland Drive"], "drive"), [
  "Drive", "Drive My Car", "Sex Drive", "Mulholland Drive",
]);
// Same title in both: yours first
assert.equal(rankTitles([t("Drive")], [t("Drive")], "drive").titles[0].mine, true);
// A description matches no titles; TMDB extras are capped and none are lost
assert.deepEqual(order(["Little Forest"], [], "slow quiet romance"), []);
const many = Array.from({ length: 9 }, (_, i) => t(`Big Romance ${i}`));
const r = rankTitles([], many, "romance");
assert.equal(r.titles.length, 5);
assert.equal(r.rest.length, 4);
// ...but titles starting with it all stay on top
assert.equal(rankTitles([], Array.from({ length: 9 }, (_, i) => t(`Spider-Man ${i}`)), "spider man").rest.length, 0);
console.log("all passed");
