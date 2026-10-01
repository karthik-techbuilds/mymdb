# Reelpick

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

## Forgot PIN
There's no email, so PIN resets are done by whoever runs the app:
```bash
node --env-file=.env.local scripts/reset-pin.mjs <username> <new 6-digit PIN>
```

## Notes
- The secret key is used only in `/api/films`, to write the shared films cache. Everything else runs as the signed-in user under row-level security.
- To start a new group, use the Groups tab. To invite people, open a group → Invite people. An owner can reset a leaked invite link.
- TMDB's terms require crediting TMDB and JustWatch. Both credits are already in the UI.
