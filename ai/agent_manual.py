"""Stage 4a: the "plan tonight" agent, by hand. No framework.

    python3 ai/agent_manual.py                                  # chat
    python3 ai/agent_manual.py "something light, under 2 hours" # one question
    python3 ai/agent_manual.py --model ollama/qwen3:8b --trace  # local model, show every step

An agent is a loop:
    1. send the conversation and the tool list to the model
    2. if it answers in text, done
    3. if it asks for tools, run them (asking the person first for anything that writes),
       append the results, go to 1
plus the guardrails that make it safe to run: a step limit, tool errors returned to the
model rather than raised, unknown tools rejected, and human approval for writes.

This file is that loop and nothing else; agent_langgraph.py builds the same agent with
LangGraph so the two can be compared.
"""

from __future__ import annotations

import argparse
import json
import time
from dataclasses import dataclass, field
from typing import Callable

from agent_models import get_chat_model
from agent_tools import SYSTEM, Tool, default_embedder, make_tools
from llm import cost_usd, fmt_cost

MAX_STEPS = 8  # model calls per question; stops runaway loops (and runaway bills)
MAX_TOOL_CALLS = 5  # read-tool calls per question; past this, tools tell the model to answer
OVER_BUDGET = {"error": "Tool budget for this question is used up. Answer now with what you already found."}


@dataclass
class Run:
    """One question's full trajectory, for printing and for evals."""
    answer: str = ""
    calls: list[dict] = field(default_factory=list)  # {"tool", "args", "result", "approved"}
    steps: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    seconds: float = 0.0
    model: str = ""

    @property
    def tokens(self) -> int:
        return self.input_tokens + self.output_tokens

    @property
    def cost(self) -> float | None:
        return cost_usd(self.model, self.input_tokens, self.output_tokens)


def ask_person(tool: Tool, args: dict) -> bool:
    return input(f"\n  The assistant wants to {tool.name}({json.dumps(args)}). Allow? [y/N] ").strip().lower() == "y"


class ManualAgent:
    def __init__(self, tools: list[Tool], model_key: str | None = None,
                 confirm: Callable[[Tool, dict], bool] = ask_person, trace: bool = False):
        self.model = get_chat_model(model_key)
        self.tools = {t.name: t for t in tools}
        self.confirm, self.trace = confirm, trace
        self.conv = self.model.conversation(SYSTEM, tools)  # keeps memory across questions

    def ask(self, question: str) -> Run:
        run, started = Run(model=self.model.key), time.time()
        self.conv.add_user(question)
        for _ in range(MAX_STEPS):
            turn = self.conv.step()
            run.steps += 1
            run.input_tokens += turn.usage.get("input", 0)
            run.output_tokens += turn.usage.get("output", 0)
            if not turn.calls:
                run.answer = turn.text.strip()
                break

            results = []
            for call in turn.calls:
                tool = self.tools.get(call.name)
                approved = True
                if tool is None:
                    result = {"error": f"Unknown tool {call.name!r}. Available: {', '.join(self.tools)}"}
                elif tool.writes and not (approved := self.confirm(tool, call.args)):
                    result = {"error": "The person declined. Don't retry; ask what they'd like instead."}
                elif not tool.writes and sum(not self.tools[c["tool"]].writes for c in run.calls if c["tool"] in self.tools) >= MAX_TOOL_CALLS:
                    result = OVER_BUDGET
                else:
                    result = tool.call(call.args)
                results.append((call, result))
                run.calls.append({"tool": call.name, "args": call.args, "result": result, "approved": approved})
                if self.trace:
                    print(f"  · {call.name}({json.dumps(call.args)}) -> {json.dumps(result, default=str)[:160]}")
            self.conv.add_tool_results(results)
        else:
            run.answer = "Sorry, I couldn't settle on something. Try telling me a bit more about what you want."
        run.seconds = time.time() - started
        return run


def build(model_key=None, trace=False, confirm=ask_person, session=None) -> ManualAgent:
    from user_session import UserSession

    tools = make_tools(session or UserSession(), default_embedder())
    return ManualAgent(tools, model_key, confirm, trace)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("question", nargs="?")
    ap.add_argument("--model", help="claude, gemini, ... or provider/model (default: LLM_AGENT, then LLM)")
    ap.add_argument("--trace", action="store_true", help="print every tool call")
    args = ap.parse_args()

    agent = build(args.model, args.trace)
    print(f"Signed in. Model: {agent.model.key}. Ctrl-C to quit.\n")
    questions = [args.question] if args.question else iter(lambda: input("you: "), None)
    for q in questions:
        if not q.strip():
            continue
        run = agent.ask(q)
        print(f"\nassistant: {run.answer}\n")
        if args.trace:
            print(f"  [{run.steps} model calls, {len(run.calls)} tool calls, {run.tokens} tokens, ~{fmt_cost(run.cost)}, {run.seconds:.1f}s]\n")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print()
