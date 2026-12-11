"""Embedding providers behind one interface. Mirrors src/lib/ai/embeddings.ts.

An embedder is identified by its key, '<provider>/<model>@<dims>', e.g.
'gemini/gemini-embedding-001@768'. That key labels every stored vector, so the
app and these scripts must build it identically.

    get_embedder()                         # from EMBEDDING_PROVIDER / _MODEL / _DIMS
    get_embedder("ollama/bge-m3@1024")     # any key, e.g. to compare models in evals

To add a provider, write a function (settings, texts, purpose) -> list of vectors and
register it in PROVIDERS.
"""

from __future__ import annotations

import json
import math
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Callable, Literal

from config import require

Purpose = Literal["document", "query"]


@dataclass(frozen=True)
class Settings:
    model: str
    dims: int


def _post(url: str, body: dict, headers: dict[str, str]) -> dict:
    """POST JSON, retrying on rate limits (429) and server errors with backoff."""
    data = json.dumps(body).encode()
    for attempt in range(1, 6):
        req = urllib.request.Request(url, data=data, headers={"content-type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                return json.load(res)
        except urllib.error.HTTPError as e:
            if (e.code == 429 or e.code >= 500) and attempt < 5:
                wait = 2**attempt
                print(f"  {e.code} from provider, retrying in {wait}s")
                time.sleep(wait)
                continue
            raise RuntimeError(f"{url} -> {e.code}: {e.read().decode()[:300]}") from e
    raise AssertionError("unreachable")


def _gemini(s: Settings, texts: list[str], purpose: Purpose) -> list[list[float]]:
    # Gemini embeds documents and queries differently, which helps retrieval.
    model = f"models/{s.model}"
    data = _post(
        f"https://generativelanguage.googleapis.com/v1beta/{model}:batchEmbedContents",
        {
            "requests": [
                {
                    "model": model,
                    "content": {"parts": [{"text": t}]},
                    "taskType": "RETRIEVAL_QUERY" if purpose == "query" else "RETRIEVAL_DOCUMENT",
                    "outputDimensionality": s.dims,
                }
                for t in texts
            ]
        },
        {"x-goog-api-key": require("GEMINI_API_KEY")},
    )
    return [e["values"] for e in data["embeddings"]]


def _openai(s: Settings, texts: list[str], purpose: Purpose) -> list[list[float]]:
    data = _post(
        "https://api.openai.com/v1/embeddings",
        {"model": s.model, "input": texts, "dimensions": s.dims},
        {"authorization": f"Bearer {require('OPENAI_API_KEY')}"},
    )
    return [d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"])]


def _ollama(s: Settings, texts: list[str], purpose: Purpose) -> list[list[float]]:
    # Local open-source models (bge-m3, qwen3-embedding, embeddinggemma, ...): `ollama pull <model>`.
    # Free and private, but only usable from these scripts, not from the deployed app.
    host = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
    data = _post(f"{host}/api/embed", {"model": s.model, "input": texts}, {})
    return data["embeddings"]


@dataclass(frozen=True)
class Provider:
    default_model: str
    batch: int
    run: Callable[[Settings, list[str], Purpose], list[list[float]]]


PROVIDERS: dict[str, Provider] = {
    "gemini": Provider("gemini-embedding-001", 100, _gemini),
    "openai": Provider("text-embedding-3-small", 512, _openai),
    "ollama": Provider("bge-m3", 32, _ollama),
}


def _normalize(v: list[float]) -> list[float]:
    """Unit length, so cosine distance behaves the same for every provider."""
    length = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / length for x in v]


@dataclass(frozen=True)
class Embedder:
    provider: str
    settings: Settings

    @property
    def key(self) -> str:
        return f"{self.provider}/{self.settings.model}@{self.settings.dims}"

    def embed(self, texts: list[str], purpose: Purpose) -> list[list[float]]:
        p = PROVIDERS[self.provider]
        out: list[list[float]] = []
        for i in range(0, len(texts), p.batch):
            vectors = p.run(self.settings, texts[i : i + p.batch], purpose)
            if vectors and len(vectors[0]) != self.settings.dims:
                raise SystemExit(
                    f"{self.key} returned {len(vectors[0])} dims; set @{len(vectors[0])} in the key instead"
                )
            out.extend(vectors)
        return [_normalize(v) for v in out]


def get_embedder(key: str | None = None) -> Embedder:
    """From a key like 'gemini/gemini-embedding-001@768', or from the environment."""
    if key:
        provider, rest = key.split("/", 1)
        model, _, dims = rest.rpartition("@")
        if not model:
            raise SystemExit(f"Embedder key must look like provider/model@dims, got {key!r}")
    else:
        provider = os.environ.get("EMBEDDING_PROVIDER", "gemini")
        model = os.environ.get("EMBEDDING_MODEL", "")
        dims = os.environ.get("EMBEDDING_DIMS", "768")
    if provider not in PROVIDERS:
        raise SystemExit(f"Unknown provider {provider!r} (have: {', '.join(PROVIDERS)})")
    return Embedder(provider, Settings(model or PROVIDERS[provider].default_model, int(dims)))
