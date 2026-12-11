"""Chat with tool calling, behind one small interface (used by agent_manual.py).

Every provider speaks a different wire format for tools; this file is where that
difference lives, so the agent loop never sees it:

    conv = get_chat_model("gemini/gemini-3.6-flash").conversation(system, tools)
    conv.add_user("pick something")
    turn = conv.step()             # Turn(text, calls=[Call(id, name, args)], usage)
    conv.add_tool_results([(call, result), ...])

Gemini: the model's turn must be sent back exactly as received. Gemini 3 models attach
"thought signatures" to function-call parts, and multi-step tool use fails without them.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

from config import require
from embedders import _post


@dataclass
class Call:
    id: str
    name: str
    args: dict


@dataclass
class Turn:
    text: str
    calls: list[Call]
    usage: dict = field(default_factory=dict)


class GeminiConversation:
    def __init__(self, model: str, system: str, tools):
        self.model, self.system, self.history = model, system, []
        self.tools = [{"functionDeclarations": [
            {"name": t.name, "description": t.description, "parametersJsonSchema": t.parameters} for t in tools
        ]}]

    def add_user(self, text: str) -> None:
        self.history.append({"role": "user", "parts": [{"text": text}]})

    def step(self) -> Turn:
        data = _post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent",
            {"systemInstruction": {"parts": [{"text": self.system}]}, "contents": self.history, "tools": self.tools,
             "generationConfig": {"temperature": 0.3}},
            {"x-goog-api-key": require("GEMINI_API_KEY")},
        )
        content = data["candidates"][0].get("content") or {"role": "model", "parts": []}
        self.history.append(content)  # verbatim: keeps thought signatures
        parts = content.get("parts", [])
        calls = [
            Call(p["functionCall"].get("id") or f"call_{i}", p["functionCall"]["name"], p["functionCall"].get("args") or {})
            for i, p in enumerate(parts) if "functionCall" in p
        ]
        text = "".join(p.get("text", "") for p in parts if not p.get("thought") and "text" in p)
        u = data.get("usageMetadata", {})
        return Turn(text, calls, {"input": u.get("promptTokenCount", 0), "output": u.get("candidatesTokenCount", 0)})

    def add_tool_results(self, results: list[tuple[Call, object]]) -> None:
        parts = []
        for call, result in results:
            response = {"name": call.name, "response": {"result": result}}
            if not call.id.startswith("call_"):
                response["id"] = call.id
            parts.append({"functionResponse": response})
        self.history.append({"role": "user", "parts": parts})


class OpenAIConversation:
    """OpenAI Chat Completions format; also spoken by Ollama, Groq, OpenRouter and others."""

    def __init__(self, model: str, system: str, tools, base_url: str, api_key: str | None):
        self.model, self.base_url, self.api_key = model, base_url, api_key
        self.history: list[dict] = [{"role": "system", "content": system}]
        self.tools = [{"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}}
                      for t in tools]

    def add_user(self, text: str) -> None:
        self.history.append({"role": "user", "content": text})

    def step(self) -> Turn:
        headers = {"authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        data = _post(f"{self.base_url}/chat/completions",
                     {"model": self.model, "messages": self.history, "tools": self.tools}, headers)
        message = data["choices"][0]["message"]
        self.history.append(message)
        calls = [Call(c["id"], c["function"]["name"], json.loads(c["function"]["arguments"] or "{}"))
                 for c in message.get("tool_calls") or []]
        u = data.get("usage", {})
        return Turn(message.get("content") or "", calls, {"input": u.get("prompt_tokens", 0), "output": u.get("completion_tokens", 0)})

    def add_tool_results(self, results: list[tuple[Call, object]]) -> None:
        for call, result in results:
            self.history.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps(result, default=str)})


@dataclass(frozen=True)
class ChatModel:
    provider: str
    model: str

    @property
    def key(self) -> str:
        return f"{self.provider}/{self.model}"

    def conversation(self, system: str, tools):
        if self.provider == "gemini":
            return GeminiConversation(self.model, system, tools)
        if self.provider == "openai":
            return OpenAIConversation(self.model, system, tools, "https://api.openai.com/v1", require("OPENAI_API_KEY"))
        if self.provider == "ollama":
            host = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
            return OpenAIConversation(self.model, system, tools, f"{host}/v1", None)
        raise SystemExit(f"Unknown provider {self.provider!r} (have: gemini, openai, ollama)")


DEFAULTS = {"gemini": "gemini-3.6-flash", "openai": "gpt-5-mini", "ollama": "qwen3:8b"}


def get_chat_model(key: str | None = None) -> ChatModel:
    if key:
        provider, _, model = key.partition("/")
    else:
        provider, model = os.environ.get("LLM_PROVIDER", "gemini"), os.environ.get("LLM_MODEL", "")
    return ChatModel(provider, model or DEFAULTS.get(provider, ""))
