"""Chat with tool calling, behind one small interface (used by agent_manual.py).

Every provider speaks a different wire format for tools; this file is where that
difference lives, so the agent loop never sees it:

    conv = get_chat_model("claude").conversation(system, tools)   # or "gemini", or a full key
    conv.add_user("pick something")
    turn = conv.step()             # Turn(text, calls=[Call(id, name, args)], usage)
    conv.add_tool_results([(call, result), ...])

Claude: thinking is on by default, so a turn can start with thinking blocks. Send the
whole assistant content back unchanged (thinking blocks included) with the tool results,
and put every tool result for a turn into one user message.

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


class AnthropicConversation:
    """Claude Messages API via the official SDK (needs ai/.venv)."""

    def __init__(self, model: str, system: str, tools):
        try:
            import anthropic
        except ImportError:
            raise SystemExit("The anthropic provider needs the SDK: run with ai/.venv/bin/python")
        self.client = anthropic.Anthropic(api_key=require("ANTHROPIC_API_KEY"))
        self.model, self.system, self.history = model, system, []
        self.tools = [{"name": t.name, "description": t.description, "input_schema": t.parameters} for t in tools]

    def add_user(self, text: str) -> None:
        self.history.append({"role": "user", "content": text})

    def step(self) -> Turn:
        res = self.client.messages.create(
            model=self.model, max_tokens=8192, system=self.system, tools=self.tools,
            messages=self.history, output_config={"effort": "medium"},
        )
        self.history.append({"role": "assistant", "content": res.content})  # verbatim, thinking blocks included
        calls = [Call(b.id, b.name, dict(b.input)) for b in res.content if b.type == "tool_use"]
        text = "".join(b.text for b in res.content if b.type == "text")
        if res.stop_reason == "refusal":
            text = text or "Sorry, I can't help with that one."
        usage = {"input": res.usage.input_tokens, "output": res.usage.output_tokens}
        return Turn(text, calls, usage)

    def add_tool_results(self, results: list[tuple[Call, object]]) -> None:
        blocks = []
        for call, result in results:
            block = {"type": "tool_result", "tool_use_id": call.id, "content": json.dumps(result, default=str)}
            if isinstance(result, dict) and "error" in result:
                block["is_error"] = True
            blocks.append(block)
        self.history.append({"role": "user", "content": blocks})  # all results in one message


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
        if self.provider == "anthropic":
            return AnthropicConversation(self.model, system, tools)
        if self.provider == "gemini":
            return GeminiConversation(self.model, system, tools)
        if self.provider == "openai":
            return OpenAIConversation(self.model, system, tools, "https://api.openai.com/v1", require("OPENAI_API_KEY"))
        if self.provider == "ollama":
            host = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
            return OpenAIConversation(self.model, system, tools, f"{host}/v1", None)
        raise SystemExit(f"Unknown provider {self.provider!r} (have: anthropic, gemini, openai, ollama)")


def get_chat_model(spec: str | None = None) -> ChatModel:
    """A short name ('claude', 'gemini'), a 'provider/model' key, or None for LLM_AGENT / LLM."""
    from llm import model_spec, resolve

    provider, _, model = resolve(spec or model_spec("agent")).partition("/")
    return ChatModel(provider, model)
