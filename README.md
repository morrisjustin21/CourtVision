# CourtVision

A private, multi-device basketball tracker: teams, rosters, game-by-game box scores,
and league-wide stat leaders. Built with React + Vite, styled with Tailwind, and backed
by a Supabase (Postgres) database.

## 1. Set up the database

1. Open your Supabase project → **SQL Editor** → **New query**.
2. Paste the entire contents of `schema.sql` (in this folder) and click **Run**.
   This creates four tables (`teams`, `players`, `games`, `player_game_stats`) and
   locks them down so only a signed-in user can read or write.

## 2. Create your login (no public sign-up)

This app has no sign-up page on purpose — you're the only person who should have access.

1. In Supabase, go to **Authentication → Users**.
2. Click **Add user → Create new user**.
3. Enter an email and password you'll remember. Check "Auto Confirm User" if offered.
4. That's the login you'll use on the site.
5. Also go to **Authentication → Providers → Email** and turn **off** "Allow new users to sign up"
   so no one else could ever register an account, even if they found the site.

## 3. Run it locally (optional, to preview before deploying)

Requires [Node.js](https://nodejs.org) installed on your computer.

```bash
npm install
npm run dev
```

This starts the site at `http://localhost:5173`. The `.env` file already has your
Supabase URL and key filled in.

## 4. Push the code to GitHub

```bash
git init
git add .
git commit -m "Initial commit"
```

Then create a new repository on github.com (keep it **private**), and follow the
"push an existing repository" instructions it shows you — something like:

```bash
git remote add origin https://github.com/YOUR_USERNAME/courtvision.git
git branch -M main
git push -u origin main
```

Note: `.env` is in `.gitignore` and will **not** be pushed to GitHub — that's intentional.

## 5. Deploy on Vercel

1. Go to vercel.com → **Add New → Project** → import your `courtvision` GitHub repo.
2. Vercel will auto-detect it as a Vite project. Before deploying, open **Environment Variables** and add:
   - `VITE_SUPABASE_URL` → your Supabase project URL
   - `VITE_SUPABASE_ANON_KEY` → your Supabase anon/publishable key
3. Click **Deploy**. In about a minute you'll get a live URL you can open from your phone or laptop.

## Using the site

- **Teams** — add teams (mark your own with "This is my team"), click into a team to manage its roster.
- **Games** — log a game between any two teams, then click into it to enter each player's box score (points, rebounds, assists, etc.) — stats save per player as you go.
- **Leaders** — league-wide per-game averages across every game you've logged, sortable by stat.

## Updating the site later

Any time you want to change something, just tell me what you'd like changed, and once
you push the updated code to GitHub, Vercel redeploys automatically.

## Automatic score checking (setup)

The app checks OSSAA schedule pages for new games and scores. It runs from two places:
Vercel Cron (once a day, built in) and GitHub Actions (`.github/workflows/score-check.yml`,
several times a day). Both call `/api/cron/check-scores`.

1. **Vercel → Project → Settings → Environment Variables** — set `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` (any long random string — the endpoint
   refuses to run without it). Optional: `NTFY_TOPIC` (see below).
2. **GitHub → repo → Settings → Secrets and variables → Actions** — add secrets `APP_URL`
   (e.g. `https://your-site.vercel.app`, no trailing slash) and `CRON_SECRET` (same value as Vercel).
3. **Optional phone alerts:** install the free **ntfy** app, subscribe to a long random topic name,
   and put the same name in Vercel as `NTFY_TOPIC`. You'll be pinged if a check fails or looks broken.
4. Every run is listed on the app's **Automation** page. Run `supabase/001_catch_up.sql` once to
   create the history table.

## Database

`schema.sql` is the original four tables. The files in `supabase/` add the rest, and must be run in
order in the Supabase SQL Editor (each is safe to re-run):

1. `001_catch_up.sql` — everything the app uses that `schema.sql` never defined (settings, review queue,
   shot zones, run history, notes columns, indexes, duplicate-game protection).
2. `002_roster_seasons.sql` — one roster per season (makes backups first).
3. `003_features.sql` — tip-off time and location on games, team aliases, the auto-approve log.
4. `004_live_tracker.sql` — the live game tracker's event log.
5. `005_backups.sql` — a log of each weekly backup, so the app can warn you if one is missed.

## What's in the app now (beyond the original)

- **Game Day** — one screen for your next game: time, place, travel, the opponent's record and top scorers,
  your last result against them, scouting notes, matchup plan, checklist, and a list of anything still missing.
- **Box score import** — drop both teams' files at once; it works out which is which and shows a preview
  (matched players, new players, points vs. the game score, wrong-team warning) before anything is saved.
- **Auto-approve** (Automation page, off by default) — applies only clear-cut schedule/score updates, logs each
  one, and has an Undo button. Everything else still waits for you.
- **Team aliases** — pick the right team once for an odd OSSAA spelling and it's remembered.

## Web addresses

Every screen has its own link, so Refresh keeps your place, the Back button works, and you can bookmark
or print any page (the browser tab title — and the header on a printout — names the page).

| Address | What it is |
|---|---|
| `/` | Dashboard |
| `/game-day` · `/game-day/<game id>` | Game Day for the next game, or a specific game |
| `/teams` · `/teams/<team id>` | All teams · one team |
| `/teams/<team id>/<tab>` | `roster`, `schedule`, `scouting-report`, `shot-charts`, `tendencies` |
| `/teams/<team id>/players/<player id>` | A player's development page |
| `/games` · `/games/<game id>` | All games · one game |
| `/live/<game id>` | The live iPad game tracker (full screen, no menu) |
| `/ready` | Season readiness: a green/red check of everything needed for game night |
| `/import` | Drop many box score files at once (reached from Needs Stats) |
| `/scout/<team id>` (`?game=<id>`) | The paste-into-Claude scouting package for a team |
| `/needs-stats` · `/tonight` · `/leaders` · `/automation` | The other tabs |

`vercel.json` has a rewrite that sends every address except `/api/...` to the app. Without it, refreshing on
a deep link would show a "404" page. Routes live in `src/router.jsx`.

## Live game tracker (iPad)

Open a game from Game Day and press **Start live tracking** (or **Live tracker** on a game's page).
It is one screen: the opponent on the left, your team on the right, each with timeouts (3 full, 2 thirty-second),
the five on the floor with foul circles, and the bench; the shot bar (shooter + 3 / 5 / 7 / 9) is pinned along the
bottom. The **Shot stats** tab has the pie chart, filters by quarter and player, and tables, and prints for halftime.

- **Opponent numbers load by themselves** from their roster on the Teams page (this season's roster), with names, so the bench is
  ready when you open the game. Game Day says how many numbers are loaded. If a number isn't on their roster, type it in.
- **Subs:** tap a bench number then a floor player, or a floor player then a bench number. "Set lineup" picks all five at once.
- **Fouls:** tap any circle on a player. BONUS shows at 5 team fouls in a quarter (counts reset each quarter).
  A player is out at 5 fouls. All of this is set at the top of `src/lib/live.js`.
- **Never loses a tap:** every tap is saved on the iPad first and copied to the `live_events` table whenever there's a
  connection. The corner of the screen says "Saved", "Syncing", or "N saved on this iPad". Undo marks an event voided; it never deletes.
- **Use one device per game.** Reopening the game on the same iPad (or another one) brings the whole game back.

## Importing many box scores at once

Needs Stats → **Import many box scores at once** (`/import`). Download the Hudl files for several games, drop them all
in, and CourtVision matches each file to a game and a team using, in order of importance: the points total against that
team's score, the jersey numbers against the roster, and (for stat-report CSVs) the names. Two files that fill both
sides of one game back each other up.

- Anything it is sure of starts ticked. Anything it is unsure of is marked **Check this one** and starts unticked.
- You can change any file's game from its drop-down, or choose "Don't import this file". Choices you make by hand are never overridden.
- A game that already has stats is never picked silently, and a file that doesn't fit the team you chose is blocked until you tick "import anyway".
- If one file fails to save, the rest still save and the failed one stays in the list.
- "Still waiting for a box score" lists what you still need to download.

The matching logic is in `src/lib/bulkMatch.js`.

## Scouting summary for Claude

Game Day → **Scouting summary for Claude** (or the Scouting Report tab → **Summary for Claude**) opens `/scout/<team id>`.
It builds a ready-to-paste package: the opponent's results, team and player numbers, shot locations, CourtVision's own
automatic flags, the last meeting with your team, and your own scouting notes, plus rules telling Claude to use only what's
there. **Copy for Claude**, paste into a Claude chat (or a Claude project), and Claude writes the one-page summary.

- **Every number is calculated by CourtVision, never by Claude.** The calculations are shared with the Scouting Report and
  Tendencies tabs (`src/lib/teamStats.js`), so the package and the tabs can't disagree. A test runs the original page code
  against the shared code on 300 random datasets.
- Your notes are copied word for word. Small samples are called out automatically (`src/lib/scoutPacket.js`).
- It runs on your Claude plan (no API key, no per-summary cost): you do the paste.
- The page also has a one-time "set it up in your Claude project" box; untick "Include the instructions" once that's done.

## Season readiness

`/ready` (and a card on the Dashboard) checks that everything needed for game night is in place: the current season, your team and
roster, upcoming games and their opponents' rosters, the automatic score check, backups, the database setup files, and the device
you're holding (time zone, saving, screen-wake). Red means broken, orange means look, and each one says how to fix it. Open it on the iPad too.

## Pasting a roster

On any team's Roster tab, **Paste a roster…** reads a roster from a text, a website or a spreadsheet (`3 Smith, 14 Jones`, `#3 Jay Smith`,
`Jay Smith 3`, or columns copied from a table). Rows that clash with the existing roster are left out until you fix them. Nothing is added until you press the button.

## Weekly backup (one-time setup)

Every Sunday GitHub makes one **encrypted** backup file of all the data (it holds students' names, so it is never stored unencrypted).

1. In Supabase → SQL Editor, run `supabase/005_backups.sql`.
2. In Supabase → Project Settings → API, copy the **Project URL** and the secret **service_role** key.
3. In GitHub → your repo → Settings → Secrets and variables → Actions → New repository secret. Add three:
   `SUPABASE_URL` (the Project URL), `SUPABASE_SERVICE_ROLE_KEY` (the service_role key), and `BACKUP_PASSPHRASE`
   (a long passphrase you choose, 12+ characters). **Write the passphrase down somewhere safe. Without it, a backup can't be opened.**
4. In GitHub → Actions → **Weekly backup** → **Run workflow**. After about a minute it should show a green check.
5. Open that run and download the **courtvision-backup** file under Artifacts (GitHub keeps them for 90 days).
6. Check that a backup really opens. In Terminal, in the project folder (after `npm install`):
   `BACKUP_PASSPHRASE="your passphrase" node scripts/restore.mjs ~/Downloads/courtvision-backup-DATE.cvbackup --inspect`
   It lists how many rows of each table are inside and changes nothing.

**If you ever need to restore:** run the five `supabase/` files in a new or empty project, then
`BACKUP_PASSPHRASE="..." SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." node scripts/restore.mjs <file> --yes`.
It adds or overwrites rows and never deletes anything, so it's safe to run twice. Logins and team logo images aren't part of the backup.

## Checks on every upload

`.github/workflows/check.yml` runs whenever files are uploaded to GitHub: it builds the site and runs every test (`npm test`).
A green check means it's good; a red X means open the run and read what failed. It would have caught the player page that was once
saved over with the Games page. The tests live in `src/__tests__/`. To run them yourself: `npm install`, then `npm test`.

## Rosters belong to a season

A player is on exactly one season's roster. A player with **no season** (added before seasons existed) is on **no** roster, bench, lineup
or opponent list until you assign one: open the team's Roster tab and use the **Assign to** box (it suggests last season, since they were
almost certainly from before this one). **Copy returning players** starts with nobody ticked, so nothing carries over unless you choose it.
The readiness page (`/ready`) lists every team that still has players without a season.

## Printed shot charts

On screen, the shot chart runs deep blue (cold) to red (hot). Printed reports use a different set of colors that get steadily **darker as a zone gets
hotter**, so black-and-white printouts read correctly (a cold zone can't look hot). Cold zones are also hatched, and a small legend is printed under the
chart. The rules are in `src/lib/heat.js`; a test (`shot-chart-colors.test.jsx`) fails if a cold zone could ever print darker than a hot one.
