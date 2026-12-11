"""Measure search quality against a hand-written test set.

    python3 ai/evaluate.py --titles                 # list title ids, to write the test set
    python3 ai/evaluate.py                          # score the default model, all three modes
    python3 ai/evaluate.py --models gemini/gemini-embedding-001@768 ollama/bge-m3@1024
    python3 ai/evaluate.py --verbose                # per-query results, to see *why* it misses

Test set: ai/eval_queries.json (copy ai/eval_queries.example.json). Each entry is a query
someone might type and the title ids a good answer must include near the top.

Metrics (higher is better, 0..1):
  hit@1     the first result is a correct one
  recall@5  share of the expected titles found in the top 5
  MRR       1 / rank of the first correct result, averaged; rewards putting it high
Also printed: similarity of the first correct vector match vs the best wrong one. A gap
between them is where the app's MIN_SIMILARITY cut-off belongs.

Each model needs its vectors first: python3 ai/build_index.py --model <key>.
Runs with the secret key, so it searches every title, not one person's groups.
"""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path

import db
from embedders import get_embedder

HERE = Path(__file__).resolve().parent
MODES = ("keyword", "vector", "hybrid")


def list_titles() -> None:
    films = db.select("films", "select=id,title,release_year,original_language&order=title")
    for f in films:
        print(f"{f['id']:<16} {f['title']} ({f['release_year']}, {f['original_language']})")


def score(results: list[str], expected: list[str]) -> dict[str, float]:
    ranks = [results.index(e) + 1 for e in expected if e in results]
    return {
        "hit@1": float(bool(results) and results[0] in expected),
        "recall@5": sum(1 for e in expected if e in results[:5]) / len(expected),
        "MRR": 1 / min(ranks) if ranks else 0.0,
    }


def evaluate(model_key: str, queries: list[dict], verbose: bool) -> None:
    embedder = get_embedder(model_key)
    vectors = embedder.embed([q["query"] for q in queries], "query")
    print(f"\n{embedder.key}")
    print(f"  {'mode':<8} {'hit@1':>6} {'recall@5':>9} {'MRR':>6}")

    for mode in MODES:
        per_query, right_sims, wrong_sims = [], [], []
        for q, v in zip(queries, vectors):
            rows = db.rpc(
                "search_titles",
                {"p_query": q["query"], "p_embedding": db.vector(v), "p_model": embedder.key, "p_mode": mode, "p_limit": 10},
            )
            ids = [r["title_id"] for r in rows]
            per_query.append(score(ids, q["expect"]))

            if mode == "vector":
                right = [r["similarity"] for r in rows if r["title_id"] in q["expect"]]
                wrong = [r["similarity"] for r in rows if r["title_id"] not in q["expect"]]
                right_sims += right[:1]  # best correct match
                wrong_sims += wrong[:1]  # best wrong match
            if verbose:
                mark = lambda i: "✓" if i in q["expect"] else " "  # noqa: E731
                print(f"    [{mode}] {q['query']!r}: " + ", ".join(f"{mark(i)}{i}" for i in ids[:5]))

        avg = {k: statistics.mean(p[k] for p in per_query) for k in per_query[0]}
        print(f"  {mode:<8} {avg['hit@1']:>6.2f} {avg['recall@5']:>9.2f} {avg['MRR']:>6.2f}")
        if mode == "vector" and right_sims and wrong_sims:
            print(
                f"           similarity: correct ≈ {statistics.median(right_sims):.2f}, "
                f"best wrong ≈ {statistics.median(wrong_sims):.2f}"
            )


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", nargs="*", help="embedder keys to compare (default: from environment)")
    ap.add_argument("--queries", type=Path, default=HERE / "eval_queries.json")
    ap.add_argument("--titles", action="store_true", help="list title ids and exit")
    ap.add_argument("--verbose", "-v", action="store_true")
    args = ap.parse_args()

    if args.titles:
        return list_titles()
    if not args.queries.exists():
        raise SystemExit(f"No test set at {args.queries}. Copy ai/eval_queries.example.json and fill it in.")

    queries = json.loads(args.queries.read_text())
    print(f"{len(queries)} queries")
    for key in args.models or [get_embedder().key]:
        evaluate(key, queries, args.verbose)


if __name__ == "__main__":
    main()
