# Noted link hubs: server job (free)

Two hubs share this job: **Humor** (`shared/humorSources` → `shared/humorFeed`, hourly) and **Ember**, the quote strip
under Home (`shared/quoteSources` → `shared/quoteFeed`, every 30 minutes). Ember starts with 9 default sources (Bangla
quotes, Tagore, Nazrul, Rumi, Sufism, Karl Marx, Marxism, poetry) until the admin saves their own list. Quotes are cut
to 3 short lines (max 200 characters) with the author's name.

GitHub Actions runs `fetch-humor.mjs` every 30 minutes (humor only on the first run of each hour). It reads the admin's links from Firestore `shared/humorSources`,
fetches each enabled site or RSS feed, and writes the newest 200 items to `shared/humorFeed`. That is the same feed
the phone and web already mix 50/50 with AI. It runs even when every phone is off.

Setup (one time):
1. Put this folder in the repo as `humor-cron/`, and `.github/workflows/humor-feed.yml` at the repo root.
2. Firebase console → Project settings → Service accounts → Generate new private key (a JSON file). Keep it secret.
3. GitHub repo → Settings → Secrets and variables → Actions → New repository secret:
   name `FIREBASE_SERVICE_ACCOUNT`, value = the whole JSON file's text. Then delete the downloaded file.
4. Actions tab → "Humor feed (hourly)" → Run workflow, to check it once.

Notes: free on public repos (private repos: about 1,440 of the 2,000 free minutes a month). GitHub may delay scheduled
runs by a few minutes, and pauses schedules in a repo with no commits for 60 days (re-enable from the Actions tab).
The admin's phone also refreshes hourly in the background as a backup.
