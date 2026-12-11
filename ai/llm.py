"""Text generation behind one interface. Mirrors src/lib/ai/llm.ts.

    get_llm()                            # from LLM_PROVIDER / LLM_MODEL
    get_llm("gemini/gemini-3.8-flash")   # any '<provider>/<model>' key
    get_llm("ollama/qwen3:8b")           # local, free, private

generate_json(system, prompt, schema) returns (parsed JSON, usage dict).
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from typing import Callable

from config import require
from embedders import _post

Raw = tuple[str, dict]  # (text, {"input_tokens": n, "output_tokens": n})


def _gemini(model: str, system: str, prompt: str, schema: dict) -> Raw:
    data = _post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json", "responseJsonSchema": schema},
        },
        {"x-goog-api-key": require("GEMINI_API_KEY")},
    )
    parts = data["candidates"][0]["content"]["parts"]
    usage = data.get("usageMetadata", {})
    return "".join(p.get("text", "") for p in parts if not p.get("thought")), {
        "input_tokens": usage.get("promptTokenCount"),
        "output_tokens": usage.get("candidatesTokenCount"),
    }


def _openai(model: str, system: str, prompt: str, schema: dict) -> Raw:
    data = _post(
        "https://api.openai.com/v1/chat/completions",
        {
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": schema, "strict": True}},
        },
        {"authorization": f"Bearer {require('OPENAI_API_KEY')}"},
    )
    usage = data.get("usage", {})
    return data["choices"][0]["message"]["content"], {
        "input_tokens": usage.get("prompt_tokens"),
        "output_tokens": usage.get("completion_tokens"),
    }


def _ollama(model: str, system: str, prompt: str, schema: dict) -> Raw:
    host = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
    data = _post(
        f"{host}/api/chat",
        {
            "model": model,
            "stream": False,
            "format": schema,
            "options": {"temperature": 0},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        },
        {},
    )
    return data["message"]["content"], {"input_tokens": data.get("prompt_eval_count"), "output_tokens": data.get("eval_count")}


PROVIDERS: dict[str, tuple[str, Callable[[str, str, str, dict], Raw]]] = {
    "gemini": ("gemini-3.6-flash", _gemini),
    "openai": ("gpt-5-mini", _openai),
    "ollama": ("qwen3:8b", _ollama),
}


@dataclass(frozen=True)
class Llm:
    provider: str
    model: str

    @property
    def key(self) -> str:
        return f"{self.provider}/{self.model}"

    def generate_json(self, system: str, prompt: str, schema: dict) -> tuple[dict, dict]:
        text, usage = PROVIDERS[self.provider][1](self.model, system, prompt, schema)
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
        return json.loads(text), usage


def get_llm(key: str | None = None) -> Llm:
    if key:
        provider, _, model = key.partition("/")
    else:
        provider, model = os.environ.get("LLM_PROVIDER", "gemini"), os.environ.get("LLM_MODEL", "")
    if provider not in PROVIDERS:
        raise SystemExit(f"Unknown provider {provider!r} (have: {', '.join(PROVIDERS)})")
    return Llm(provider, model or PROVIDERS[provider][0])
