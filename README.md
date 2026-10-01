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
3. **Authentication → Email Templates.** Sign-in uses a 6-digit code, not a link. In both the **Magic Link** and **Confirm signup** templates, replace the link with the code:
   ```html
   <h2>Your Reelpick code</h2>
   <p>Enter this code to sign in: <strong>{{ .Token }}</strong></p>
   ```
4. **Authentication → Emails → SMTP Settings.** You have to set up custom SMTP. Supabase's built-in mailer only sends to members of your Supabase team and only a few emails an hour, so your friends would never get their codes. Free options:
   - Gmail with an [app password](https://myaccount.google.com/apppasswords): host `smtp.gmail.com`, port 465, about 500 emails a day.
   - Brevo or Resend free tier (Resend needs a domain you own).
5. **Authentication → URL Configuration.** Set the Site URL to your deployed URL.
6. **Project Settings → API Keys.** Copy the URL, the publishable key and the secret key.

### 2. TMDB
Make a free account at [themoviedb.org](https://www.themoviedb.org/), then go to **Settings → API**, request an API key (choose "personal / non-commercial") and copy the **API Read Access Token**.

### 3. Run locally
For testing before email (SMTP) is set up, `.env.local` can turn on either shortcut. Remove both before inviting real people.
- `NEXT_PUBLIC_DEV_GUEST_LOGIN=true` skips sign-in: each browser becomes its own guest. Needs **Allow anonymous sign-ins** on in Supabase.
- `NEXT_PUBLIC_DEV_PASSWORD_LOGIN=true` uses email + password instead of emailed codes. Needs **Confirm email** off.

```bash
cp .env.example .env.local   # fill in the four values
npm install
npm run dev                  # http://localhost:3000
```

### 4. Deploy
Import the repo into Vercel (or Netlify) on your personal account and add the same four environment variables. Then:
- **iPhone:** open the site in Safari → Share → Add to Home Screen.
- **Android:** Chrome → menu → Install app.

## Notes
- The secret key is used only in `/api/films`, to write the shared films cache. Everything else runs as the signed-in user under row-level security.
- To start a new group, use the Groups tab. To invite people, open a group → Invite people. An owner can reset a leaked invite link.
- TMDB's terms require crediting TMDB and JustWatch. Both credits are already in the UI.
