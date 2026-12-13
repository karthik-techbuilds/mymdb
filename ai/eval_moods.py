"""Score the mood tagger against moods people actually chose.

    ai/.venv/bin/python ai/eval_moods.py                    # prompt as shipped (shots from the JSON)
    ai/.venv/bin/python ai/eval_moods.py --shots 0 3 8      # compare zero-shot with few-shot
    ai/.venv/bin/python ai/eval_moods.py --models claude gemini   # compare models: quality and cost
    ai/.venv/bin/python ai/eval_moods.py --verbose          # every miss, to see what it gets wrong

Ground truth: every recommendation that has both a note and moods. Its moods were picked
by the person who wrote it, so they're the labels; the tagger sees the same title and
note they saw. It's a multi-label task (several moods per title), so it's scored per mood:

  precision  of the moods it suggested, how many the person also chose
  recall     of the moods the person chose, how many it suggested
  F1         the balance of the two (the main number)
  exact      share of recommendations where it matched the set exactly (strict)

Baseline: always suggest the 2 most common moods. A tagger that can't clearly beat that
isn't worth an API call.

Few-shot examples come from *other* recommendations only (leave-one-out); showing the
model the answer it's being graded on would inflate the score.

People disagree about moods too, so a perfect score isn't possible or the goal. Read
the misses: some will be the model being right and the label being thin.
"""

from __future__ import annotations

import argparse
import json
import random
import re
from collections import Counter
from pathlib import Path

import db
from llm import cost_usd, fmt_cost, get_llm

SPEC = json.loads((Path(__file__).resolve().parent.parent / "src/lib/ai/prompts/mood_tagger.json").read_text())
LABELS = list(SPEC["moods"])

SCHEMA = {
    "type": "object",
    "properties": {
        "moods": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"mood": {"type": "string", "enum": LABELS}, "evidence": {"type": "string"}},
                "required": ["mood", "evidence"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["moods"],
    "additionalProperties": False,
}


def fill(template: str, **values) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: str(values.get(m.group(1), m.group(0))), template)


def clean(s: str) -> str:
    return re.sub(r"</?(title|note|example)\b[^>]*>", "", s, flags=re.I)


def load_cases() -> list[dict]:
    """Recommendations with a note and moods, joined to their title text."""
    recs = db.select("recommendations", "select=id,title_id,note,moods,created_at&note=not.is.null&moods=neq.{}&order=created_at.desc")
    docs = {d["doc_key"]: d["content"] for d in db.select("search_docs", "select=doc_key,content&kind=eq.title")}
    return [
        {**r, "title": docs[f"title:{r['title_id']}"]}
        for r in recs
        if f"title:{r['title_id']}" in docs and r["note"].strip()
    ]


def build_prompt(case: dict, pool: list[dict], shots: int) -> tuple[str, str]:
    examples = ""
    if shots:
        others = [c for c in pool if c["title_id"] != case["title_id"]][:shots]  # leave-one-out
        if others:
            examples = SPEC["examples_header"] + "\n".join(
                fill(SPEC["example"], title=clean(o["title"]), note=clean(o["note"]), moods=", ".join(o["moods"])) for o in others
            )
    system = fill(
        SPEC["system"],
        max_moods=SPEC["max_moods"],
        moods="\n".join(f"- {k}: {v}" for k, v in SPEC["moods"].items()),
        examples=examples,
    )
    return system, fill(SPEC["user"], title=clean(case["title"]), note=clean(case["note"].strip()))


def predict(llm, case: dict, pool: list[dict], shots: int, usage: Counter) -> list[str]:
    system, prompt = build_prompt(case, pool, shots)
    data, u = llm.generate_json(system, prompt, SCHEMA)
    usage["input"] += u.get("input_tokens") or 0
    usage["output"] += u.get("output_tokens") or 0
    usage["calls"] += 1
    seen: list[str] = []
    for m in data.get("moods", []):
        if m.get("mood") in LABELS and m["mood"] not in seen:
            seen.append(m["mood"])
    return seen[: SPEC["max_moods"]]


def report(name: str, pairs: list[tuple[set[str], set[str]]], per_mood: bool = False, cost: str = "") -> None:
    tp = sum(len(p & t) for p, t in pairs)
    fp = sum(len(p - t) for p, t in pairs)
    fn = sum(len(t - p) for p, t in pairs)
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    exact = sum(p == t for p, t in pairs) / len(pairs)
    print(f"  {name:<22} P {precision:.2f}  R {recall:.2f}  F1 {f1:.2f}  exact {exact:.2f}  {cost}".rstrip())
    if per_mood:
        print(f"    {'mood':<18} {'P':>5} {'R':>5} {'n':>4}")
        for label in LABELS:
            ltp = sum(label in p and label in t for p, t in pairs)
            lfp = sum(label in p and label not in t for p, t in pairs)
            lfn = sum(label not in p and label in t for p, t in pairs)
            if ltp + lfp + lfn:
                lp = f"{ltp / (ltp + lfp):.2f}" if ltp + lfp else "  -"
                lr = f"{ltp / (ltp + lfn):.2f}" if ltp + lfn else "  -"
                print(f"    {label:<18} {lp:>5} {lr:>5} {ltp + lfn:>4}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", nargs="*", default=[None],
                    help="names from models.json (claude, gemini, ...) or provider/model keys (default: LLM_MOODS, then LLM)")
    ap.add_argument("--shots", type=int, nargs="*", help=f"few-shot counts to compare (default: {SPEC['shots']})")
    ap.add_argument("--limit", type=int, default=50, help="max recommendations to grade")
    ap.add_argument("--seed", type=int, default=7, help="shuffle seed for which examples are shown")
    ap.add_argument("--verbose", "-v", action="store_true")
    args = ap.parse_args()

    cases = load_cases()
    if len(cases) < 5:
        raise SystemExit(f"Only {len(cases)} recommendations have both a note and moods; need at least 5 to say anything.")
    graded = cases[: args.limit]
    pool = cases[:]
    random.Random(args.seed).shuffle(pool)

    print(f"{len(graded)} recommendations, prompt v{SPEC['version']}\n")
    common = [m for m, _ in Counter(m for c in cases for m in c["moods"]).most_common(2)]
    report(f"baseline ({', '.join(common)})", [(set(common), set(c["moods"])) for c in graded])

    for spec in args.models:
        llm = get_llm(spec, feature="moods")
        print(f"\n{llm.key}")
        for shots in args.shots if args.shots is not None else [SPEC["shots"]]:
            pairs, usage = [], Counter()
            for c in graded:
                predicted = predict(llm, c, pool, shots, usage)
                pairs.append((set(predicted), set(c["moods"])))
                if args.verbose and set(predicted) != set(c["moods"]):
                    print(f"    {c['title'].splitlines()[0]}\n      note: {c['note']}\n      chose: {c['moods']}  suggested: {predicted}")
            per_call = (usage["input"] + usage["output"]) / max(usage["calls"], 1)
            cost = cost_usd(llm.key, usage["input"], usage["output"])
            report(f"{shots}-shot", pairs, per_mood=args.verbose,
                   cost=f"{per_call:.0f} tok/call  {fmt_cost(cost)} total")


if __name__ == "__main__":
    main()
