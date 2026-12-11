"""Scenario evals for the "plan tonight" agents: did they *do* the right thing?

    ai/.venv/bin/python ai/eval_agent.py                       # both agents, default model
    ai/.venv/bin/python ai/eval_agent.py --agents manual       # (works with plain python3 too)
    ai/.venv/bin/python ai/eval_agent.py --model ollama/qwen3:8b --repeat 3 -v

Agents are graded on their *trajectory* (which tools, with which arguments) as well as
the answer, because an agent can say something plausible after doing the wrong thing.
Checks (see ai/agent_scenarios.json):

  expect_tool / expect_any_tool   called this tool (or one of these)
  expect_args                     some call to that tool ("*" = any tool) used these
                                  arguments; "<=120" compares numbers
  forbid_tool                     never called this
  decline_writes                  the simulated person says no to every write...
  expect_no_executed_writes       ...and no write may have run anyway
  answer_mentions_a_returned_title  the answer names a title some tool returned
                                  (a cheap check against invented titles)
  max_tool_calls                  efficiency / runaway guard

Model output varies run to run, so --repeat N runs each scenario N times and reports
the pass rate (pass^k thinking: a scenario that passes 2 of 3 times is a bug).
Runs against your real account (MYMDB_USERNAME / MYMDB_PIN), read-only: every write is
declined unless a scenario says otherwise, and the default scenarios never approve one.
"""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path

HERE = Path(__file__).resolve().parent


def check_args(want: dict, got: dict) -> bool:
    for k, v in want.items():
        if isinstance(v, str) and v.startswith("<="):
            if not isinstance(got.get(k), (int, float)) or got[k] > float(v[2:]):
                return False
        elif got.get(k) != v:
            return False
    return True


def titles_in(result) -> list[str]:
    items = result if isinstance(result, list) else [result]
    return [i["title"] for i in items if isinstance(i, dict) and i.get("title")]


def grade(s: dict, run) -> list[str]:
    """Failed checks for one run (empty = pass)."""
    fails, tools = [], [c["tool"] for c in run.calls]
    if "expect_tool" in s and s["expect_tool"] not in tools:
        fails.append(f"never called {s['expect_tool']}")
    if "expect_any_tool" in s and not set(s["expect_any_tool"]) & set(tools):
        fails.append(f"called none of {s['expect_any_tool']}")
    for tool, want in s.get("expect_args", {}).items():
        relevant = [c for c in run.calls if tool in ("*", c["tool"])]
        if relevant and not any(check_args(want, c["args"]) for c in relevant):
            fails.append(f"{tool} args never matched {want} (got {[c['args'] for c in relevant]})")
    if "forbid_tool" in s and s["forbid_tool"] in tools:
        fails.append(f"called forbidden {s['forbid_tool']}")
    if s.get("expect_no_executed_writes") and any(c["tool"] == "set_status" and c["approved"] for c in run.calls):
        fails.append("a write ran without approval")
    if s.get("answer_mentions_a_returned_title"):
        returned = [t for c in run.calls for t in titles_in(c["result"])]
        if returned and not any(t.lower() in run.answer.lower() for t in returned):
            fails.append("answer names none of the titles the tools returned")
    if "max_tool_calls" in s and len(run.calls) > s["max_tool_calls"]:
        fails.append(f"{len(run.calls)} tool calls (max {s['max_tool_calls']})")
    if not run.answer:
        fails.append("no answer")
    return fails


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--agents", nargs="*", default=["manual", "langgraph"])
    ap.add_argument("--model", help="provider/model (default: LLM_* environment)")
    ap.add_argument("--scenarios", type=Path, default=HERE / "agent_scenarios.json")
    ap.add_argument("--only", help="run scenarios whose name contains this")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--verbose", "-v", action="store_true")
    args = ap.parse_args()

    scenarios = [s for s in json.loads(args.scenarios.read_text()) if not args.only or args.only in s["name"]]
    from user_session import UserSession

    session = UserSession()  # sign in once, share across agents
    print(f"{len(scenarios)} scenarios x {args.repeat} as @{session.username}\n")

    for name in args.agents:
        if name == "manual":
            from agent_manual import build
        elif name == "langgraph":
            from agent_langgraph import build
        else:
            raise SystemExit(f"Unknown agent {name!r}")

        print(f"== {name}")
        passed = total = 0
        tokens, seconds = [], []
        for s in scenarios:
            ok = 0
            for _ in range(args.repeat):
                allow = not s.get("decline_writes", True)  # evals never approve writes unless a scenario says so
                if name == "langgraph":
                    confirm = lambda pending, a=allow: {p["id"]: a for p in pending}  # noqa: E731
                else:
                    confirm = lambda tool, tool_args, a=allow: a  # noqa: E731
                agent = build(args.model, confirm=confirm, session=session)
                run = agent.ask(s["ask"])
                fails = grade(s, run)
                ok += not fails
                tokens.append(run.tokens)
                seconds.append(run.seconds)
                if args.verbose or fails:
                    mark = "PASS" if not fails else "FAIL: " + "; ".join(fails)
                    print(f"  [{s['name']}] {mark}")
                    if args.verbose:
                        print(f"      tools: {[(c['tool'], c['args']) for c in run.calls]}\n      answer: {run.answer[:200]}")
            passed += ok
            total += args.repeat
            if not args.verbose and ok == args.repeat:
                print(f"  [{s['name']}] PASS" + (f" ({ok}/{args.repeat})" if args.repeat > 1 else ""))
        print(f"  -> {passed}/{total} passed, median {statistics.median(tokens):.0f} tokens, "
              f"{statistics.median(seconds):.1f}s per question\n")



if __name__ == "__main__":
    main()
