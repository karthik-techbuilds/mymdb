"""The "Plan tonight" agent's tools, defined once and shared by every implementation
(agent_manual.py, agent_langgraph.py, ...).

Tool design rules followed here, because the model only knows a tool by its name,
description and parameter schema:
  - Descriptions say *when* to use the tool, not just what it does.
  - Parameters are few, typed, and use enums wherever the app has a fixed vocabulary.
  - Results are small JSON with only what the model needs (tokens cost money and attention).
  - Errors come back as {"error": "..."} with a hint, so the model can recover instead of crashing.
  - Tools that change data are marked writes=True; every implementation must ask the
    person before running them.
  - Everything runs as the signed-in person (UserSession), so RLS limits what the agent sees.
"""

from __future__ import annotations

import functools
import json
import urllib.parse
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from user_session import UserSession

PROMPTS = Path(__file__).resolve().parent.parent / "src/lib/ai/prompts"
MOODS = list(json.loads((PROMPTS / "mood_tagger.json").read_text())["moods"])
# Instructions and tool definitions are shared with the app (src/lib/ai/agent/), so evals
# here test exactly what ships. Only the implementations below are Python-specific.
SPEC = json.loads((PROMPTS / "plan_agent.json").read_text().replace('"$MOODS"', json.dumps(MOODS)))
SYSTEM = SPEC["system"]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    parameters: dict  # JSON Schema for the arguments
    fn: Callable[..., Any]
    writes: bool = False

    def call(self, args: dict) -> Any:
        """Run with only the declared arguments; turn failures into a message for the model."""
        allowed = self.parameters.get("properties", {})
        clean = {k: v for k, v in (args or {}).items() if k in allowed and v is not None}
        try:
            return self.fn(**clean)
        except Exception as e:  # noqa: BLE001 - the model should see every failure
            return {"error": f"{type(e).__name__}: {e}"}


@functools.cache
def default_embedder():
    """The configured embedder, or None (search then falls back to keywords). Checked once."""
    from embedders import get_embedder

    try:
        e = get_embedder()
        e.embed(["warm up"], "query")
        return e
    except (SystemExit, Exception):  # noqa: BLE001 - no key, offline, ...
        return None


def _summary(f: dict) -> dict:
    """The few fields of a title the model needs to choose and explain."""
    providers = f.get("providers_in") or {}
    out = {
        "title_id": f["id"],
        "title": f["title"],
        "year": f.get("release_year"),
        "type": "series" if f.get("media_type") == "tv" else "film",
        "language": f.get("original_language"),
        "genres": f.get("genres"),
        "stream_in_india": [p["name"] for p in providers.get("stream", [])][:4] or None,
        "overview": (f.get("overview") or "")[:280] or None,
    }
    if f.get("media_type") == "tv":
        out["seasons"] = f.get("seasons")
        out["episode_minutes"] = f.get("runtime")
    else:
        out["minutes"] = f.get("runtime")
    return out


def _friends_say(rows: list[dict], limit: int | None = None, chars: int | None = None) -> list[str]:
    """Friends' notes and verdicts from why_watch_sources rows, optionally capped."""
    out = []
    for x in [r for r in rows if r["kind"] in ("note", "verdict")][:limit]:
        c = x["content"]
        out.append(f"{x['label']}: {c[:chars] + '…' if chars and len(c) > chars else c}")
    return out


def _q(value: str) -> str:
    """URL-encode a value from the model so it can't add query parameters."""
    return urllib.parse.quote(str(value), safe="")


def _in(ids: list[str]) -> str:
    """PostgREST in-list; ':' is reserved there, so each id is quoted."""
    return "in.(" + ",".join('"' + i.replace('"', "") + '"' for i in ids) + ")"


def make_tools(s: UserSession, embedder=None) -> list[Tool]:
    def film(title_id: str) -> dict | None:
        rows = s.select("films", f"select=*&id=eq.{_q(title_id)}")
        return rows[0] if rows else None

    def with_notes(ids: list[str]) -> list[dict]:
        """Summary + friends' notes + own status, so the model can answer without title_details."""
        films = {f["id"]: f for f in s.select("films", "select=*&id=" + _q(_in(ids)))}
        mine = {m["title_id"]: m for m in s.select(
            "user_films", f"select=title_id,status,reaction&user_id=eq.{s.user_id}&title_id=" + _q(_in(ids)))}
        out = []
        for i in ids:
            if i not in films:
                continue
            notes = s.rpc("why_watch_sources", {"p_title_id": i, "p_model": None}) or []
            m = mine.get(i)
            out.append({**_summary(films[i]), "friends_say": _friends_say(notes, 3, 200),
                        "my_status": {"status": m["status"], "reaction": m["reaction"]} if m else None})
        return out

    def pick_title(source="both", kind=None, max_minutes=None, max_seasons=None, language=None, genre=None,
                   mood=None, rewatch="no", exclude=None, count=2):
        count = min(max(int(count or 2), 1), 3)
        asked = {"mood": mood, "genre": genre, "max_minutes": None if kind == "tv" else max_minutes,
                 "max_seasons": None if kind == "movie" else max_seasons, "rewatch": rewatch or "no"}

        def draw(f):
            ids: list[str] = []
            for _ in range(count):
                title_id = s.rpc("pick_film", {
                    "p_source": source, "p_kind": kind, "p_max_runtime": f["max_minutes"],
                    "p_max_seasons": f["max_seasons"], "p_language": language, "p_genre": f["genre"],
                    "p_mood": f["mood"], "p_exclude": (exclude or []) + ids, "p_rewatch": f["rewatch"],
                })
                if not title_id:
                    break
                ids.append(title_id)
            return ids

        # Same loosening order as the app (src/lib/ai/agent/tools.ts).
        steps = [("mood", {"mood": None}), ("genre", {"genre": None}),
                 ("length", {"max_minutes": None, "max_seasons": None}),
                 ("include titles they've seen", {"rewatch": "also"})]
        filters, relaxed = asked, []
        ids = draw(filters)
        for label, change in steps:
            if ids:
                break
            nxt = {**filters, **change}
            if nxt == filters:
                continue
            filters = nxt
            relaxed.append(label)
            ids = draw(filters)
        if not ids:
            return {"result": "Nothing matches, even with mood, genre, length and rewatches relaxed. "
                              "Try search_library or another language or kind."}
        titles = with_notes(ids)
        if relaxed:
            return {"note": f"Nothing matched every filter, so these relax: {', '.join(relaxed)}. Tell the person.",
                    "titles": titles}
        return titles

    def search_library(query, kind=None, language=None, max_minutes=None):
        vector = embedder.embed([query], "query")[0] if embedder else None
        rows = s.rpc("search_titles", {
            "p_query": query,
            "p_embedding": "[" + ",".join(f"{x:.7g}" for x in vector) + "]" if vector else None,
            "p_model": embedder.key if embedder else None,
            "p_mode": "hybrid" if vector else "keyword",
            "p_kind": kind, "p_language": language, "p_max_runtime": max_minutes, "p_limit": 5,
        })
        if not rows:
            return {"result": "No titles in your groups or list match that."}
        return with_notes([r["title_id"] for r in rows])

    def title_details(title_id):
        f = film(title_id)
        if not f:
            return {"error": f"No title {title_id!r}. Use a title_id returned by another tool, like 'movie:123'."}
        sources = s.rpc("why_watch_sources", {"p_title_id": title_id, "p_model": None})
        mine = s.select("user_films", f"select=status,reaction&user_id=eq.{s.user_id}&title_id=eq.{_q(title_id)}")
        return {
            **_summary(f),
            "overview": f.get("overview"),
            "tagline": f.get("tagline"),
            "friends_say": _friends_say(sources),
            "my_status": mine[0] if mine else None,
        }

    def my_history(limit=15):
        rows = s.select(
            "user_films",
            f"select=status,reaction,updated_at,films(id,title,genres,original_language,runtime,media_type)"
            f"&user_id=eq.{s.user_id}&order=updated_at.desc&limit={min(int(limit), 40)}",
        )
        label = {1: "liked", -1: "disliked", None: None}
        return [
            {"title_id": r["films"]["id"], "title": r["films"]["title"], "status": r["status"],
             "verdict": label[r["reaction"]], "genres": r["films"]["genres"], "language": r["films"]["original_language"]}
            for r in rows if r.get("films")
        ]

    def set_status(title_id, status):
        current = s.select("user_films", f"select=status&user_id=eq.{s.user_id}&title_id=eq.{_q(title_id)}")
        if current and current[0]["status"] == "watched":
            return {"error": "Already marked as watched; leaving it alone."}
        if not film(title_id):
            return {"error": f"No title {title_id!r}."}
        s.upsert("user_films", {"user_id": s.user_id, "title_id": title_id, "status": status,
                                "updated_at": datetime.now(timezone.utc).isoformat()}, on_conflict="user_id,title_id")
        return {"result": f"{title_id} is now '{status}' on your list."}

    impl = {f.__name__: f for f in (pick_title, search_library, title_details, my_history, set_status)}
    return [Tool(t["name"], t["description"], t["parameters"], impl[t["name"]], t.get("writes", False)) for t in SPEC["tools"]]

