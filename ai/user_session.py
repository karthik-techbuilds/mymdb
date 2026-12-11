"""Act as one MyMDb user, so row-level security applies exactly as it does in the app.

The agent must not use the secret key: with it, "my groups" would mean everyone's groups.
Instead it signs in with a username and PIN (like the app does) and sends that person's
access token with every request.

    MYMDB_USERNAME / MYMDB_PIN in .env.local, or it asks.
"""

from __future__ import annotations

import getpass
import json
import os
import urllib.error
import urllib.parse
import urllib.request

from config import require

DOMAIN = "users.mymdb.app"  # must match src/lib/auth.ts


class UserSession:
    def __init__(self, username: str | None = None, pin: str | None = None):
        self.base = require("NEXT_PUBLIC_SUPABASE_URL").rstrip("/")
        self.key = require("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
        username = (username or os.environ.get("MYMDB_USERNAME") or input("MyMDb username: ")).strip().lower().lstrip("@")
        pin = pin or os.environ.get("MYMDB_PIN") or getpass.getpass("PIN: ")
        auth = self._call(
            "POST", "/auth/v1/token?grant_type=password", {"email": f"{username}@{DOMAIN}", "password": pin}, token=None
        )
        self.token = auth["access_token"]
        self.user_id = auth["user"]["id"]
        self.username = username

    def _call(self, method: str, path: str, body=None, token: str | None = "", prefer: str | None = None):
        headers = {"apikey": self.key, "content-type": "application/json"}
        bearer = self.token if token == "" else token
        if bearer:
            headers["authorization"] = f"Bearer {bearer}"
        if prefer:
            headers["prefer"] = prefer
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                raw = res.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            detail = e.read().decode()[:300]
            if "/auth/" in path:
                raise SystemExit(f"Sign-in failed ({e.code}): {detail}") from e
            raise RuntimeError(f"{method} {path.split('?')[0]} -> {e.code}: {detail}") from e

    def rpc(self, name: str, args: dict):
        return self._call("POST", f"/rest/v1/rpc/{name}", args)

    def select(self, table: str, query: str):
        return self._call("GET", f"/rest/v1/{table}?{query}")

    def upsert(self, table: str, row: dict, on_conflict: str):
        return self._call(
            "POST",
            f"/rest/v1/{table}?on_conflict={urllib.parse.quote(on_conflict)}",
            row,
            prefer="resolution=merge-duplicates,return=minimal",
        )
