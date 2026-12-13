"""Text generation behind one interface. Mirrors src/lib/ai/llm.ts.

    get_llm()                     # from LLM (or LLM_PROVIDER / LLM_MODEL); default "claude"
    get_llm(feature="moods")      # LLM_MOODS overrides LLM for that feature
    get_llm("gemini")             # a short name from src/lib/ai/models.json ...
    get_llm("gemini/gemini-3.6-flash")  # ... or any '<provider>/<model>' key
    get_llm("local")              # ollama: free, private

generate_json(system, prompt, schema) returns (parsed JSON, usage dict).
cost_usd(key, input_tokens, output_tokens) estimates spend from the shared price table.

The anthropic provider uses the official SDK, so run scripts with ai/.venv/bin/python
(see ai/requirements-agents.txt); the other providers need only the standard library.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from config import require
from embedders import _post

Raw = tuple[str, dict]

MODELS = json.loads((Path(__file__).resolve().parent.parent / "src/lib/ai/models.json").read_text())
NAMED: dict[str, dict] = MODELS["models"]


def resolve(spec: str) -> str:
    """'claude' -> 'anthropic/claude-haiku-5-5'; a full 'provider/model' key passes through."""
    if spec in NAMED:
        return NAMED[spec]["key"]
    if "/" not in spec:
        raise SystemExit(f"Unknown model {spec!r} (names: {', '.join(NAMED)}, or provider/model)")
    return spec


def model_spec(feature: str | None = None) -> str:
    """Which model the environment asks for: LLM_<FEATURE>, then LLM, then LLM_PROVIDER/LLM_MODEL."""
    env = os.environ
    if feature and env.get(f"LLM_{feature.upper()}"):
        return env[f"LLM_{feature.upper()}"]
    if env.get("LLM"):
        return env["LLM"]
    if env.get("LLM_PROVIDER"):
        if env.get("LLM_MODEL"):
            return f"{env['LLM_PROVIDER']}/{env['LLM_MODEL']}"
        return next((m["key"] for m in NAMED.values() if m["key"].startswith(env["LLM_PROVIDER"] + "/")), env["LLM_PROVIDER"])
    return MODELS["default"]


def cost_usd(key: str, input_tokens: int | None, output_tokens: int | None) -> float | None:
    price = next((m for m in NAMED.values() if m["key"] == key), None)
    if not price or price["input"] is None or price["output"] is None or input_tokens is None or output_tokens is None:
        return None
    return (input_tokens * price["input"] + output_tokens * price["output"]) / 1e6


def fmt_cost(usd: float | None) -> str:
    return "n/a" if usd is None else f"${usd:.4f}"  # (text, {"input_tokens": n, "output_tokens": n})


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


_claude = None


def _anthropic(model: str, system: str, prompt: str, schema: dict) -> Raw:
    """Claude via the SDK. No temperature (current models reject it); effort instead.
    Thinking is on by default, so read text blocks by type and leave max_tokens room."""
    global _claude
    if _claude is None:
        try:
            import anthropic
        except ImportError:
            raise SystemExit("The anthropic provider needs the SDK: run with ai/.venv/bin/python "
                             "(pip install -r ai/requirements-agents.txt)")
        _claude = anthropic.Anthropic(api_key=require("ANTHROPIC_API_KEY"))
    res = _claude.messages.create(
        model=model,
        max_tokens=4096,
        system=system,
        messages=[{"role": "user", "content": prompt}],
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
    )
    if res.stop_reason == "refusal":
        raise RuntimeError(f"Claude declined ({res.stop_details.category if res.stop_details else 'no category'})")
    if res.stop_reason == "max_tokens":
        raise RuntimeError("Claude ran out of tokens before finishing the JSON")
    text = "".join(b.text for b in res.content if b.type == "text")
    return text, {"input_tokens": res.usage.input_tokens, "output_tokens": res.usage.output_tokens}


PROVIDERS: dict[str, Callable[[str, str, str, dict], Raw]] = {
    "anthropic": _anthropic,
    "gemini": _gemini,
    "openai": _openai,
    "ollama": _ollama,
}


@dataclass(frozen=True)
class Llm:
    provider: str
    model: str

    @property
    def key(self) -> str:
        return f"{self.provider}/{self.model}"

    def generate_json(self, system: str, prompt: str, schema: dict) -> tuple[dict, dict]:
        text, usage = PROVIDERS[self.provider](self.model, system, prompt, schema)
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
        return json.loads(text), usage


def get_llm(spec: str | None = None, feature: str | None = None) -> Llm:
    key = resolve(spec or model_spec(feature))
    provider, _, model = key.partition("/")
    if provider not in PROVIDERS:
        raise SystemExit(f"Unknown provider {provider!r} (have: {', '.join(PROVIDERS)})")
    return Llm(provider, model)
