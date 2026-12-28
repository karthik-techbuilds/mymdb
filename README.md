# MyMDb

Film and series recommendations from your own people, a "pick for me" button that ends the scrolling, and AI features that search by meaning and explain why you might like a title.

MyMDb is a personal project, built with [Claude Code](https://claude.com/claude-code). Stack: Next.js 16 (App Router) as a PWA, Supabase (auth, Postgres with pgvector, row-level security), the TMDB API, and Python with LangGraph for the AI tooling and evaluations.

## Features

- **Private groups.** Each group sees only its own recommendations. One person can be in several groups.
- **Recommend** any film or series in any language (searched from TMDB) with a one-line "why you must watch it".
- **Your own list.** Add any title to watch, or log one you've seen, without recommending it to anyone.
- **Pick for me** chooses one title from your groups, your own list, or both, filtered by length, language, genre and mood. It skips anything you've seen, skipped or recommended yourself. Titles recommended by more people come up more often.
- **Browse** your groups' titles by language, genre or mood.
- **Mood tags and trailers.** Recommendations carry moods; picks and title pages link to the trailer.
- **Where to watch in India** on every pick (TMDB / JustWatch data).
- **Feedback.** Mark a title watched with 👍/👎 and the person who recommended it sees how it landed.
- **Notifications.** Optional, per device: a friend recommends something, or rates something you recommended.

## AI features

Each feature comes with a way to measure it. Details and commands are further down.

- **Search by meaning.** Hybrid search: Postgres full-text search plus embeddings in pgvector, over friends' notes, moods and TMDB details. Vectors are stored per embedding model, so models can be compared side by side. Measured with a hand-written test set (hit@1, recall@5, MRR).
- **"Why would I like this?"** An AI-written case for a title, built only from sources you can see: friends' notes and verdicts, TMDB details, and similar titles you liked. Every reason shows its sources, and reasons citing nothing real are dropped. An LLM-as-judge script checks how faithful the answers are.
- **Mood suggestions.** The LLM suggests moods from the fixed list when you recommend a title. The prompt is scored against the moods people actually chose, comparing zero-shot with few-shot.
- **"Plan tonight" agent** (command line, for now). A tool-using assistant that picks from your groups and list, runs as you so it sees only what you see, and asks before changing anything. Built twice to compare approaches: a hand-written loop and a LangGraph graph with checkpointing and human approval. Scenario evals cover both.

## Setup

### 1. Supabase
1. Create a project on your **personal** Supabase account. Pick the Mumbai region (`ap-south-1`).
2. Apply the migrations in [`supabase/migrations/`](supabase/migrations/): with the CLI, `supabase db push --db-url "<session pooler URL>"` (see step 5), or by running each file in order in the **SQL Editor**.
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

### 5. Database migrations (GitHub Actions)
After setup, new files in `supabase/migrations/` are applied by [db-migrations.yml](.github/workflows/db-migrations.yml): a pull request shows which migrations would run (a dry run), and merging to `main` applies them in order. Each migration runs in its own transaction, so one that fails changes nothing and stops the rest. Add a migration as the next number (`0012_something.sql`), and write it so the currently deployed app keeps working, because Vercel deploys at the same time.

One-time setup:
1. **Connection string.** Supabase dashboard → **Connect** → **Session pooler** (GitHub's runners need it; the direct connection is IPv6-only). Fill in your database password; if the password has symbols like `@` or `#`, URL-encode them.
2. **Record what's already applied.** The CLI tracks applied migrations in `supabase_migrations.schema_migrations`, which doesn't exist when migrations were run by hand in the SQL editor. Without it, the CLI would treat every file as new; the workflow refuses to run in that case. Record the files you've already run (leave out any you haven't, and the workflow will apply them):
   ```bash
   supabase migration repair --db-url "<session pooler URL>" --status applied 0001 0002 0003 0004 0005 0006 0007 0008 0009
   supabase db push --db-url "<session pooler URL>" --dry-run   # lists what's still to apply
   ```
   To check whether `0010` and `0011` ran: in the SQL editor, `select to_regclass('public.search_docs'), to_regclass('public.why_watch_answers');` (non-null means applied).
3. **GitHub secret.** Repo → **Settings → Secrets and variables → Actions** → new secret `SUPABASE_DB_URL` with the connection string.
4. **Optional approval.** **Settings → Environments → production** → add yourself as a required reviewer, so every apply waits for your click.

### 6. Notifications (optional)
Web push to phones and browsers, switched on per device from the card on Home or under **You → Notifications**. On iPhone it needs iOS 16.4+ and the app on the Home Screen. Until this is set up, the section stays hidden.

1. Make a key pair once: `npx web-push generate-vapid-keys`. Add the two values as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, locally and on Vercel, then deploy (the public key is built into the app). Keep the pair: changing it means everyone has to turn notifications on again.
2. Apply migration `0013`, then tell the database where the app is, in the Supabase SQL editor:
   ```sql
   select vault.create_secret('https://<your app>', 'app_url');
   ```

Database triggers notice new recommendations and ratings wherever they're made, and call `/api/push/send` through `pg_net` ([migration 0013](supabase/migrations/0013_notifications.sql)). If nothing arrives, look at `select * from net._http_response order by created desc limit 5;` and the route's logs on Vercel. Tests: `npm run test:notifications` (see the top of the file for the local database it needs).

## AI setup and evaluation

### Search by meaning
Search also finds titles from your groups and list by description ("slow quiet romance"), using friends' notes and moods as well as TMDB details. It combines keyword search with embeddings stored in Postgres (pgvector); see [migration 0010](supabase/migrations/0010_semantic_search.sql).

1. Run migration `0010` and set `GEMINI_API_KEY` (free at aistudio.google.com) locally and on Vercel. Without it, search falls back to keywords.
2. Build the index once: `python3 ai/build_index.py`. After that, new titles and notes are embedded automatically after searches.
3. Measure quality: copy `ai/eval_queries.example.json` to `ai/eval_queries.json`, fill it in (`python3 ai/evaluate.py --titles` lists ids), then run `python3 ai/evaluate.py`.

To switch embedding model, change `EMBEDDING_PROVIDER` / `EMBEDDING_MODEL` / `EMBEDDING_DIMS`, run `build_index.py` again, then deploy. Vectors are stored per model, so models can be compared side by side: `python3 ai/evaluate.py --models gemini/gemini-embedding-001@768 ollama/bge-m3@1024`.

### Why would I like this?
On a title you haven't seen, an AI-written case for watching it, built only from sources you can see: friends' notes and verdicts, TMDB details, and titles you liked that are similar. Every reason shows the sources it came from; reasons citing nothing real are dropped. See [migration 0011](supabase/migrations/0011_why_watch.sql) and [whyWatch.ts](src/lib/ai/whyWatch.ts).

Run migration `0011` (after `0010`), and set `ANTHROPIC_API_KEY` locally and on Vercel. Text generation defaults to Claude Haiku 5.5; embeddings stay on Gemini because Claude has no embeddings API. The answer card shows which model wrote it. Answers are cached per person until their sources change, and saved with those sources, so `ai/.venv/bin/python ai/judge_why.py` can check how faithful they are (add `--judge anthropic/claude-sonnet-5-5` for a stronger judge).

### Mood suggestions
When recommending, "Suggest" next to Mood asks the LLM to pick moods from the fixed list, based on your note and the title. They arrive pre-selected; you change them as you like. The prompt is in [mood_tagger.json](src/lib/ai/prompts/mood_tagger.json), shared with `python3 ai/eval_moods.py`, which scores it against the moods people actually chose (`--shots 0 3 8` compares zero-shot with few-shot).

#### Switching models (Claude or Gemini)
Models are named in [models.json](src/lib/ai/models.json) (`claude`, `claude-sonnet`, `gemini`, `gemini-lite`, `gpt`, `local`), with their prices. Pick one with `LLM=gemini`, or per feature with `LLM_WHY_WATCH`, `LLM_MOODS` and `LLM_AGENT`; a full `provider/model` key works too. On Vercel a change applies on the next deploy, and cached answers regenerate because they're keyed by model.

To decide on evidence, compare quality and cost side by side:

```bash
ai/.venv/bin/python ai/eval_moods.py --models claude gemini        # F1 and cost per model
ai/.venv/bin/python ai/eval_agent.py --models claude gemini        # pass rate, tokens, cost, speed
ai/.venv/bin/python ai/judge_why.py --model gemini --judge claude-sonnet   # faithfulness of one writer
```

The Python scripts use the Claude SDK, so run them with `ai/.venv/bin/python` once the venv below is set up.

### "Plan tonight" agent
A chat assistant that picks from your groups and list using tools (pick, search, title details, your history, add to list). It signs in as you, so it sees exactly what you see in the app, and asks before changing anything. Built twice to compare approaches:

```bash
python3.14 -m venv ai/.venv && ai/.venv/bin/pip install -r ai/requirements-agents.txt
ai/.venv/bin/python ai/agent_manual.py --trace     # hand-written agent loop, no framework
ai/.venv/bin/python ai/agent_langgraph.py --trace  # the same agent in LangGraph
ai/.venv/bin/python ai/eval_agent.py -v            # scenario evals for both
```

Set `MYMDB_USERNAME` and `MYMDB_PIN` in `.env.local` to skip the sign-in prompt.

The same agent runs in the app at `/plan` (LangGraph JS, [src/lib/ai/agent/](src/lib/ai/agent/)), with conversations saved in Postgres (migration `0012`). Its instructions and tools live in [plan_agent.json](src/lib/ai/prompts/plan_agent.json), shared with the Python agents. Tests: `npm run test:agent` (scripted model, real checkpointer on a local database: memory, approval, tool budget, step limit) and `LLM_AGENT=gemini npm run smoke:agent` (the real model with canned tool results). Tools are in `ai/agent_tools.py`; scenarios in `ai/agent_scenarios.json`.

### Connect Claude (MCP)
`/api/mcp` serves the same five tools as the "Plan tonight" chat ([src/lib/mcp/tools.ts](src/lib/mcp/tools.ts), built on the same definitions and code), so Claude, ChatGPT or any MCP client can pick from your groups and list using its own model. It signs in through Supabase's OAuth 2.1 server: the client finds it at `/.well-known/oauth-protected-resource/api/mcp`, sends you to `/oauth/consent` (username + PIN if signed out), and you tap Allow. The token is an ordinary Supabase access token for you, so RLS applies exactly as in the app; four tools are read-only, and `set_status` (add to your list) is marked as a write so the client asks first.

- Switch on once: Supabase -> Authentication -> OAuth Server: enable, authorization path `/oauth/consent`, allow dynamic registration.
- Connect: claude.ai -> Settings -> Connectors -> Add custom connector -> `https://<your app>/api/mcp`. Claude Code: `claude mcp add --transport http mymdb https://<your app>/api/mcp`.
- Revoke: remove the connector in the client; Supabase lists registered clients under Authentication -> OAuth Apps.

## Forgot PIN
There's no email, so PIN resets are done by whoever runs the app:
```bash
node --env-file=.env.local scripts/reset-pin.mjs <username> <new 6-digit PIN>
```

## Notes
- The secret key is used only in `/api/films`, to write the shared films cache. Everything else runs as the signed-in user under row-level security.
- To start a new group, use the Groups tab. To invite people, open a group → Invite people. An owner can reset a leaked invite link.
- TMDB's terms require crediting TMDB and JustWatch. Both credits are already in the UI.

## License

[MIT](LICENSE)
