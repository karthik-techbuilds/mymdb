# MyMDb

Film recommendations from your own people, and a "pick for me" button that ends the scrolling.

- **Private groups.** Each group sees only its own recommendations. One person can be in several groups.
- **Recommend** any film in any language (searched from TMDB) with a one-line "why you must watch it".
- **Your own list.** Add any film to watch (or log one you've seen) without recommending it to anyone.
- **Pick for me** chooses one film from your groups, your own list, or both, filtered by length, language, genre and mood. It skips anything you've seen, skipped or recommended yourself. You get one re-roll. Films recommended by more people come up more often.
- **Browse** your groups' films in rows by language, genre or mood.
- **Mood tags and trailers.** Recommendations carry up to three moods; picks and film pages link to the trailer. A 👍 offers to recommend the film to a group in one tap.
- **Where to watch in India** is shown on every pick (TMDB / JustWatch data, refreshed every 3 days).
- **Feedback.** Mark a film watched with 👍/👎 and the person who recommended it sees how it landed.

Stack: Next.js 16 (App Router) installed as a PWA, Supabase (auth + Postgres + row-level security), and the TMDB API.

## Setup

### 1. Supabase
1. Create a project on your **personal** Supabase account. Pick the Mumbai region (`ap-south-1`).
2. Open **SQL Editor** and run each file in [`supabase/migrations/`](supabase/migrations/) in order (`0001`, `0002`, `0003`, …).
3. **Authentication → Sign In / Providers → Email:** keep it enabled and turn **Confirm email OFF**. Sign-in is username + 6-digit PIN; behind the scenes each username is a placeholder email that never receives mail, so nothing is ever sent and no SMTP is needed.
4. Turn **Allow anonymous sign-ins** off (the app doesn't use them).
5. **Authentication → URL Configuration.** Set the Site URL to your deployed URL.
6. **Project Settings → API Keys.** Copy the URL, the publishable key and the secret key.

### 2. TMDB
Make a free account at [themoviedb.org](https://www.themoviedb.org/), then go to **Settings → API**, request an API key (choose "personal / non-commercial") and copy the **API Read Access Token**.

### 3. Run locally
```bash
cp .env.example .env.local   # fill in the four values
npm install
npm run dev                  # http://localhost:3000
```

### 4. Deploy
Import the repo into Vercel (or Netlify) on your personal account and add the same four environment variables. Then:
- **iPhone:** open the site in Safari → Share → Add to Home Screen.
- **Android:** Chrome → menu → Install app.

## Search by meaning
Search also finds titles from your groups and list by description ("slow quiet romance"), using friends' notes and moods as well as TMDB details. It combines keyword search with embeddings stored in Postgres (pgvector); see [migration 0010](supabase/migrations/0010_semantic_search.sql).

1. Run migration `0010` and set `GEMINI_API_KEY` (free at aistudio.google.com) locally and on Vercel. Without it, search falls back to keywords.
2. Build the index once: `python3 ai/build_index.py`. After that, new titles and notes are embedded automatically after searches.
3. Measure quality: copy `ai/eval_queries.example.json` to `ai/eval_queries.json`, fill it in (`python3 ai/evaluate.py --titles` lists ids), then run `python3 ai/evaluate.py`.

To switch embedding model, change `EMBEDDING_PROVIDER` / `EMBEDDING_MODEL` / `EMBEDDING_DIMS`, run `build_index.py` again, then deploy. Vectors are stored per model, so models can be compared side by side: `python3 ai/evaluate.py --models gemini/gemini-embedding-001@768 ollama/bge-m3@1024`.

## Why would I like this?
On a title you haven't seen, an AI-written case for watching it, built only from sources you can see: friends' notes and verdicts, TMDB details, and titles you liked that are similar. Every reason shows the sources it came from; reasons citing nothing real are dropped. See [migration 0011](supabase/migrations/0011_why_watch.sql) and [whyWatch.ts](src/lib/ai/whyWatch.ts).

Run migration `0011` (after `0010`). It uses the same `GEMINI_API_KEY`; set `LLM_MODEL` to a current model. Answers are cached per person until their sources change, and saved with those sources, so `python3 ai/judge_why.py` can check how faithful they are.

## Mood suggestions
When recommending, "Suggest" next to Mood asks the LLM to pick moods from the fixed list, based on your note and the title. They arrive pre-selected; you change them as you like. The prompt is in [mood_tagger.json](src/lib/ai/prompts/mood_tagger.json), shared with `python3 ai/eval_moods.py`, which scores it against the moods people actually chose (`--shots 0 3 8` compares zero-shot with few-shot).

## "Plan tonight" agent (command line, for now)
A chat assistant that picks from your groups and list using tools (pick, search, title details, your history, add to list). It signs in as you, so it sees exactly what you see in the app, and asks before changing anything. Built twice to compare approaches:

```bash
python3 ai/agent_manual.py --trace                 # hand-written agent loop, no framework
python3.14 -m venv ai/.venv && ai/.venv/bin/pip install -r ai/requirements-agents.txt
ai/.venv/bin/python ai/agent_langgraph.py --trace  # the same agent in LangGraph
ai/.venv/bin/python ai/eval_agent.py -v            # scenario evals for both
```

Set `MYMDB_USERNAME` and `MYMDB_PIN` in `.env.local` to skip the sign-in prompt. Tools are in `ai/agent_tools.py`; scenarios in `ai/agent_scenarios.json`.

## Forgot PIN
There's no email, so PIN resets are done by whoever runs the app:
```bash
node --env-file=.env.local scripts/reset-pin.mjs <username> <new 6-digit PIN>
```

## Notes
- The secret key is used only in `/api/films`, to write the shared films cache. Everything else runs as the signed-in user under row-level security.
- To start a new group, use the Groups tab. To invite people, open a group → Invite people. An owner can reset a leaked invite link.
- TMDB's terms require crediting TMDB and JustWatch. Both credits are already in the UI.
