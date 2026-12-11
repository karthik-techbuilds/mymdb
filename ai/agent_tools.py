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

MOODS = list(json.loads((Path(__file__).resolve().parent.parent / "src/lib/ai/prompts/mood_tagger.json").read_text())["moods"])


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

    def pick_title(source="both", kind=None, max_minutes=None, max_seasons=None, language=None, genre=None,
                   mood=None, rewatch="no", exclude=None):
        title_id = s.rpc("pick_film", {
            "p_source": source, "p_kind": kind, "p_max_runtime": max_minutes, "p_max_seasons": max_seasons,
            "p_language": language, "p_genre": genre, "p_mood": mood, "p_exclude": exclude or [], "p_rewatch": rewatch,
        })
        if not title_id:
            return {"result": "Nothing matches these filters. Try loosening one (mood and genre are the strictest)."}
        f = film(title_id)
        return _summary(f) if f else {"error": f"{title_id} not found"}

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
        films = {f["id"]: f for f in s.select("films", "select=*&id=" + _q(_in([r["title_id"] for r in rows])))}
        return [
            {**_summary(films[r["title_id"]]), "matched_friend_note": r["best_note"]}
            for r in rows if r["title_id"] in films
        ]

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
            "friends_say": [f"{x['label']}: {x['content']}" for x in sources if x["kind"] in ("note", "verdict")],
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

    lang = {"type": "string", "description": "ISO 639-1 original-language code, e.g. 'ml' Malayalam, 'hi' Hindi, 'ko' Korean"}
    return [
        Tool(
            "pick_title",
            "Pick ONE random title the person hasn't seen, from their groups' recommendations and/or their own list, "
            "matching the filters. Titles more friends recommended come up more often. Use this for 'pick something', "
            "'what should I watch'. Call again with `exclude` for another option.",
            {"type": "object", "properties": {
                "source": {"type": "string", "enum": ["groups", "list", "both"], "description": "where to pick from; default both"},
                "kind": {"type": "string", "enum": ["movie", "tv", "anime", "animation", "documentary"]},
                "max_minutes": {"type": "integer", "description": "maximum film length in minutes (films only)"},
                "max_seasons": {"type": "integer", "description": "maximum number of seasons (series only)"},
                "language": lang,
                "genre": {"type": "string", "description": "TMDB genre name, e.g. 'Thriller', 'Comedy', 'Drama'"},
                "mood": {"type": "string", "enum": MOODS, "description": "only matches titles friends tagged with it"},
                "rewatch": {"type": "string", "enum": ["no", "also", "only"], "description": "include titles they liked before"},
                "exclude": {"type": "array", "items": {"type": "string"}, "description": "title_ids already offered"},
            }},
            pick_title,
        ),
        Tool(
            "search_library",
            "Search the person's groups and list by description or words, e.g. 'slow quiet romance' or 'heist'. "
            "Use when they describe what they want rather than asking for a random pick. Returns up to 5 matches.",
            {"type": "object", "properties": {
                "query": {"type": "string"},
                "kind": {"type": "string", "enum": ["movie", "tv"]},
                "language": lang,
                "max_minutes": {"type": "integer"},
            }, "required": ["query"]},
            search_library,
        ),
        Tool(
            "title_details",
            "Full details of one title: overview, length, where to stream in India, what friends said about it, "
            "and the person's own status. Use before recommending a title, to explain why.",
            {"type": "object", "properties": {"title_id": {"type": "string", "description": "like 'movie:123' or 'tv:456'"}},
             "required": ["title_id"]},
            title_details,
        ),
        Tool(
            "my_history",
            "What the person watched, liked, disliked, is watching or saved recently, newest first. "
            "Use to understand their taste or avoid repeating something.",
            {"type": "object", "properties": {"limit": {"type": "integer", "description": "default 15, max 40"}}},
            my_history,
        ),
        Tool(
            "set_status",
            "Add a title to the person's list ('watchlist') or mark that they started it ('watching'). "
            "CHANGES their data: only when they ask for it.",
            {"type": "object", "properties": {
                "title_id": {"type": "string"},
                "status": {"type": "string", "enum": ["watchlist", "watching"]},
            }, "required": ["title_id", "status"]},
            set_status,
            writes=True,
        ),
    ]


SYSTEM = """You are MyMDb's "plan tonight" assistant. You help one person choose what to watch, using only
titles from their friends' recommendations and their own list, which you reach through tools.

- Use tools to find titles. Never suggest a title that no tool returned, and never invent details about one.
- Turn what they say into filters: "under 2 hours" -> max_minutes 120, "Malayalam" -> language "ml",
  "a series" -> kind "tv", "something light" -> mood "feel_good" or "comfort" (if nothing matches, retry without mood).
- Offer one or two good options, not a long list. For each: one line on why, its length, and where to stream it in India.
  Quote what a friend said when there is something.
- Only change their list when they ask; the app will ask them to confirm.
- Be brief and warm. Reply in plain text, no markdown tables."""
