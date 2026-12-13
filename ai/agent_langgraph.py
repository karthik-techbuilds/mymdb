r"""Stage 4b: the same "plan tonight" agent, as a LangGraph graph.

    ai/.venv/bin/python ai/agent_langgraph.py "something light, under 2 hours" --trace
    ai/.venv/bin/python ai/agent_langgraph.py --model openai/gpt-5-mini

Setup once:  python3.14 -m venv ai/.venv && ai/.venv/bin/pip install -r ai/requirements-agents.txt

Same tools (agent_tools.py), same system prompt, same guardrails as agent_manual.py; the
difference is the shape. LangGraph makes the loop an explicit graph of nodes over a
typed state:

    START -> agent --(asks for a write?)--> approve --> tools --> agent ... -> END
                   \--(asks for reads)-----------------> tools
                   \--(answers in text)--> END

What the framework adds over the hand-written loop:
  - Checkpointing: the state is saved after every node (InMemorySaver here; Postgres or
    SQLite in production), keyed by thread_id. Conversations persist and can resume.
  - interrupt(): a node can pause the whole run to wait for a person, and continue later,
    even in another process, with Command(resume=...). That's human-in-the-loop.
  - recursion_limit: the step limit, enforced by the runtime.
  - The graph can be drawn, streamed node by node, and traced (LangSmith).

Why approval is its own node: when a run resumes after interrupt(), LangGraph re-runs
the interrupted node from the top. If one node both ran tools and asked for approval,
everything before the interrupt (including any earlier writes) would run twice. So
"approve" only asks, and "tools" only executes.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
from typing import Literal

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.types import Command, interrupt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agent_manual import MAX_STEPS, MAX_TOOL_CALLS, OVER_BUDGET, Run  # noqa: E402
from agent_tools import SYSTEM, Tool, default_embedder, make_tools  # noqa: E402
from llm import fmt_cost  # noqa: E402


class State(MessagesState):
    approvals: dict[str, bool]  # tool_call_id -> did the person allow it


def chat_model(key: str | None):
    """LangChain chat model from a 'provider/model' key, mirroring agent_models.py."""
    from agent_models import get_chat_model

    m = get_chat_model(key)
    if m.provider == "anthropic":
        from langchain_anthropic import ChatAnthropic

        # No temperature: current Claude models reject non-default sampling settings.
        return ChatAnthropic(model=m.model, api_key=os.environ["ANTHROPIC_API_KEY"], max_tokens=8192, effort="medium")
    if m.provider == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(model=m.model, api_key=os.environ["GEMINI_API_KEY"], temperature=0.3)
    from langchain_openai import ChatOpenAI

    if m.provider == "openai":
        return ChatOpenAI(model=m.model, api_key=os.environ["OPENAI_API_KEY"])
    if m.provider == "ollama":
        host = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
        return ChatOpenAI(model=m.model, base_url=f"{host}/v1", api_key="ollama")
    raise SystemExit(f"Unknown provider {m.provider!r}")


def build_graph(tools: list[Tool], model, checkpointer=None):
    by_name = {t.name: t for t in tools}
    # Same schemas as the manual agent, in the OpenAI function format LangChain accepts for any provider.
    llm = model.bind_tools([
        {"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}}
        for t in tools
    ])

    def agent(state: State):
        return {"messages": [llm.invoke([SystemMessage(SYSTEM), *state["messages"]])]}

    def route(state: State) -> Literal["approve", "tools", "__end__"]:
        calls = state["messages"][-1].tool_calls if isinstance(state["messages"][-1], AIMessage) else []
        if not calls:
            return END
        return "approve" if any(by_name.get(c["name"]) and by_name[c["name"]].writes for c in calls) else "tools"

    def approve(state: State):
        writes = [c for c in state["messages"][-1].tool_calls if by_name.get(c["name"]) and by_name[c["name"]].writes]
        # Pauses the run. The caller shows these to the person and resumes with {call_id: True/False}.
        decisions = interrupt([{"id": c["id"], "tool": c["name"], "args": c["args"]} for c in writes])
        return {"approvals": {c["id"]: bool(decisions.get(c["id"])) for c in writes}}

    def run_tools(state: State):
        approvals = state.get("approvals") or {}
        # Read-tool results since the person's latest message: this question's budget so far.
        last_human = max(i for i, m in enumerate(state["messages"]) if isinstance(m, HumanMessage))
        used = sum(isinstance(m, ToolMessage) and not getattr(by_name.get(m.name), "writes", False)
                   for m in state["messages"][last_human + 1:])
        out = []
        for c in state["messages"][-1].tool_calls:
            tool = by_name.get(c["name"])
            if tool is None:
                result = {"error": f"Unknown tool {c['name']!r}. Available: {', '.join(by_name)}"}
            elif tool.writes and not approvals.get(c["id"]):
                result = {"error": "The person declined. Don't retry; ask what they'd like instead."}
            elif not tool.writes and used >= MAX_TOOL_CALLS:
                result = OVER_BUDGET
            else:
                result = tool.call(c["args"])
                used += not tool.writes
            out.append(ToolMessage(json.dumps(result, default=str), tool_call_id=c["id"], name=c["name"]))
        return {"messages": out, "approvals": {}}

    g = StateGraph(State)
    g.add_node("agent", agent)
    g.add_node("approve", approve)
    g.add_node("tools", run_tools)
    g.add_edge(START, "agent")
    g.add_conditional_edges("agent", route)
    g.add_edge("approve", "tools")
    g.add_edge("tools", "agent")
    return g.compile(checkpointer=checkpointer or InMemorySaver())


def ask_person(pending: list[dict]) -> dict[str, bool]:
    return {
        p["id"]: input(f"\n  The assistant wants to {p['tool']}({json.dumps(p['args'])}). Allow? [y/N] ").strip().lower() == "y"
        for p in pending
    }


class GraphAgent:
    """Same ask() -> Run interface as ManualAgent, so evals can run both."""

    def __init__(self, tools: list[Tool], model, confirm=ask_person, trace=False, key=""):
        self.key = key
        self.graph = build_graph(tools, model)
        self.confirm, self.trace = confirm, trace
        self.thread = {"configurable": {"thread_id": str(uuid.uuid4())}, "recursion_limit": 3 * MAX_STEPS}

    def ask(self, question: str) -> Run:
        run, started = Run(model=self.key), time.time()
        seen = len(self.graph.get_state(self.thread).values.get("messages", []))
        payload = {"messages": [HumanMessage(question)]}
        while True:
            try:
                self.graph.invoke(payload, self.thread)
            except Exception as e:  # recursion limit and the like
                if "recursion" not in type(e).__name__.lower() and "Recursion" not in str(e):
                    raise
                run.answer = "Sorry, I couldn't settle on something. Try telling me a bit more about what you want."
                break
            state = self.graph.get_state(self.thread)
            pending = [i.value for i in state.interrupts]
            if not pending:
                break
            payload = Command(resume=self.confirm(pending[0]))

        messages = self.graph.get_state(self.thread).values["messages"][seen:]
        approvals_asked = {}
        for m in messages:
            if isinstance(m, AIMessage):
                run.steps += 1
                u = m.usage_metadata or {}
                run.input_tokens += u.get("input_tokens", 0)
                run.output_tokens += u.get("output_tokens", 0)
                for c in m.tool_calls:
                    approvals_asked[c["id"]] = c
            elif isinstance(m, ToolMessage):
                c = approvals_asked.get(m.tool_call_id, {"name": m.name, "args": {}})
                result = json.loads(m.content)
                declined = isinstance(result, dict) and "declined" in str(result.get("error", ""))
                run.calls.append({"tool": c["name"], "args": c["args"], "result": result, "approved": not declined})
                if self.trace:
                    print(f"  · {c['name']}({json.dumps(c['args'])}) -> {m.content[:160]}")
        if not run.answer and messages and isinstance(messages[-1], AIMessage):
            run.answer = messages[-1].text.strip() if hasattr(messages[-1], "text") else str(messages[-1].content)
        run.seconds = time.time() - started
        return run


def build(model_key=None, trace=False, confirm=ask_person, session=None) -> GraphAgent:
    from user_session import UserSession

    from agent_models import get_chat_model

    tools = make_tools(session or UserSession(), default_embedder())
    return GraphAgent(tools, chat_model(model_key), confirm, trace, key=get_chat_model(model_key).key)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("question", nargs="?")
    ap.add_argument("--model", help="claude, gemini, ... or provider/model (default: LLM_AGENT, then LLM)")
    ap.add_argument("--trace", action="store_true")
    ap.add_argument("--draw", action="store_true", help="print the graph as Mermaid and exit")
    args = ap.parse_args()

    if args.draw:
        from langchain_core.language_models.fake_chat_models import FakeListChatModel

        class Drawable(FakeListChatModel):
            def bind_tools(self, tools, **kw):
                return self

        print(build_graph([], Drawable(responses=[""])).get_graph().draw_mermaid())
        return

    agent = build(args.model, args.trace)
    print(f"Signed in. Model: {agent.key}. Ctrl-C to quit.\n")
    questions = [args.question] if args.question else iter(lambda: input("you: "), None)
    for q in questions:
        if q.strip():
            run = agent.ask(q)
            print(f"\nassistant: {run.answer}\n")
            if args.trace:
                print(f"  [{run.steps} model calls, {len(run.calls)} tool calls, {run.tokens} tokens, ~{fmt_cost(run.cost)}, {run.seconds:.1f}s]\n")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print()
