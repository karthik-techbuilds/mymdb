"""Embed every search doc that's new or changed, for one embedding model.

    python3 ai/build_index.py                              # the model in .env.local (EMBEDDING_*)
    python3 ai/build_index.py --model ollama/bge-m3@1024   # another model, e.g. to compare in evals
    python3 ai/build_index.py --show 3                     # print a few docs to see what gets embedded

The database keeps search_docs in sync with films and recommendations (triggers in
migration 0010). This script only catches the vectors up, so it's safe to re-run: docs
that already have an up-to-date vector for this model are skipped.
"""

import argparse
import time

import db
from embedders import get_embedder


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", help="embedder key, provider/model@dims (default: from environment)")
    ap.add_argument("--batch", type=int, default=50, help="docs per round trip")
    ap.add_argument("--pause", type=float, default=1.0, help="seconds between batches (free tiers rate-limit)")
    ap.add_argument("--show", type=int, metavar="N", help="print N docs that would be embedded, then stop")
    args = ap.parse_args()

    embedder = get_embedder(args.model)
    print(f"Embedder: {embedder.key}")

    if args.show:
        for d in db.rpc("search_docs_to_embed", {"p_model": embedder.key, "p_limit": args.show}):
            print(f"\n--- {d['doc_key']}\n{d['content']}")
        return

    total, started = 0, time.time()
    while True:
        docs = db.rpc("search_docs_to_embed", {"p_model": embedder.key, "p_limit": args.batch})
        if not docs:
            break
        vectors = embedder.embed([d["content"] for d in docs], "document")
        db.upsert(
            "search_embeddings",
            [
                {"doc_key": d["doc_key"], "model": embedder.key, "content_hash": d["content_hash"], "embedding": db.vector(v)}
                for d, v in zip(docs, vectors)
            ],
            on_conflict="doc_key,model",
        )
        total += len(docs)
        print(f"  embedded {total} docs")
        time.sleep(args.pause)

    print(f"Done: {total} docs embedded in {time.time() - started:.1f}s" if total else "Already up to date.")


if __name__ == "__main__":
    main()
