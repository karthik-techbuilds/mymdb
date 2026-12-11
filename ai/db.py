"""A minimal Supabase (PostgREST) client using the secret key.

The secret key bypasses row-level security, so these scripts see every group's data.
Keep it on your machine and in the server environment only.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request

from config import require

URL = require("NEXT_PUBLIC_SUPABASE_URL").rstrip("/") + "/rest/v1"
KEY = require("SUPABASE_SECRET_KEY")


def _request(method: str, path: str, body=None, prefer: str | None = None):
    headers = {"apikey": KEY, "authorization": f"Bearer {KEY}", "content-type": "application/json"}
    if prefer:
        headers["prefer"] = prefer
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(URL + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            raw = res.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Supabase {method} {path} -> {e.code}: {e.read().decode()[:500]}") from e


def rpc(name: str, args: dict):
    return _request("POST", f"/rpc/{name}", args)


def select(table: str, query: str = "select=*"):
    return _request("GET", f"/{table}?{query}")


def upsert(table: str, rows: list[dict], on_conflict: str):
    _request("POST", f"/{table}?on_conflict={on_conflict}", rows, prefer="resolution=merge-duplicates")


def vector(v: list[float]) -> str:
    """pgvector's text format."""
    return "[" + ",".join(f"{x:.7g}" for x in v) + "]"
