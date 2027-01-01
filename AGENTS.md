# AGENTS.md

Context and rules for AI coding tools (Claude, ChatGPT / Codex, Cursor, Copilot, Gemini and others). People can read it too.

## What this project is

A public website that tracks new factories and project progress in Kulim, Batu Kawan and Bayan Lepas, and open jobs across northern Malaysia (Penang, Kedah, Perlis and Perak). It updates itself once per day.

- Live site: https://greenfield.duitpoket.fun
- Readers: job seekers and manufacturing professionals. Many use a phone.
- It is free. There is no payment and no donation.

## Where to work

| Path | State |
| --- | --- |
| `cloudflare/` | **The active product (version 2).** Work here. |
| Everything else except `README.md`, `AGENTS.md`, `CLAUDE.md`, `VERSION` and `.github/workflows/tests.yml` | The old version 1 (Python, Streamlit, Supabase). Not maintained. Do not change it unless the owner asks. |

- `.github/workflows/scrape.yml` is the old data pipeline. It is turned off on GitHub. Do not turn it on.
- `.github/workflows/release.yml` writes old links into release notes. Do not use it. Use `gh release create`.

## Commands

Run these in `cloudflare/`. Use Node.js 24.11 or later (see `engines` in `package.json` for other versions).

```sh
npm ci              # install
npm test            # all tests, no Cloudflare account needed
npm run check       # format, lint and types
npm run format      # fix the format
npm run dev         # local page and database
npm run deploy      # PUBLISHES the live site: only when the owner asks
```

- Before you finish a code change, `npm test` and `npm run check` must pass. GitHub runs both on every pull request.
- A merge does not publish the site. `npm run deploy` is a separate step.
- This project uses the Cloudflare CLI `cf` and `cloudflare.config.ts`. Do not add Wrangler or a `wrangler` configuration file.
- On Windows, if the project path is very long, set `TRACKER_STATE` to a short folder for local data.

## How it works

```
Schedule 06:00 Malaysia (22:00 UTC)
  -> Workflow DailyUpdate (src/daily.ts)
       news part: 4 feeds -> AI reads new articles -> code verifies -> D1
       jobs part: 21 employer career sites, 3 per run -> D1
  -> snapshot: one JSON document (src/snapshot.ts)
  -> GET /api/snapshot -> page (web/main.ts)
```

| File in `cloudflare/` | Purpose |
| --- | --- |
| `cloudflare.config.ts` | Worker, database, bucket, schedule and limits |
| `src/index.ts` | Routes: `GET /api/snapshot`, `POST /api/leads` |
| `src/daily.ts` | The daily run and its order |
| `src/pipeline.ts` | Reads sources and saves rows |
| `src/extract.ts` | AI models, prompt, and `verify()` for each answer |
| `src/match.ts` | Company names, areas, job categories, Malaysia date |
| `src/sources/news.ts`, `src/sources/jobs.ts` | Lists of news feeds and employers |
| `src/snapshot.ts` | Builds the public JSON |
| `src/lead-rules.ts` | Survey rules, shared by page and server |
| `src/leads.ts` | Saves the survey privately |
| `web/main.ts`, `web/styles.css`, `index.html` | The page. Plain TypeScript, no framework |
| `web/unlock.ts` | The Premium dialog |
| `public/theme.js` | Sets the theme and the Free or Premium view before the page appears |
| `migrations/` | Database changes, in order |

## Rules that must stay true

**Data**
1. The 20 original projects (`origin = 'core'`) never change. The daily run only adds `updates` rows and new projects with `origin = 'auto'`.
2. AI output is never trusted alone. `verify()` must reject an answer if its quote, company, area or numbers are not in the article. Do not weaken it.
3. The pipeline runs once per day. Do not add a public way to start it.
4. Read only pages that a site's robots.txt allows. If a career site refuses automated reading, leave all sites of its system alone for the day. Do not go around blocks, CAPTCHAs or bot checks, and keep the pauses between requests.
5. A job gets an area only from its advert (place, postcode or site name). Never guess it from the employer.
6. A failed source keeps its old data.
7. Do not invent projects, jobs, numbers or dates.

**Privacy**
1. Survey answers and resumes are personal data. They go only to the D1 table `leads` and the private R2 bucket `greenfield-resumes`.
2. Never put them in the snapshot, a public route, the browser storage, logs, tests, issues or commits.
3. Do not add a route that reads, lists or exports leads. Do not give the bucket a public address.
4. Use made-up data in tests.

**Product**
1. No payment, price, donation link, analytics, login or newsletter, unless the owner asks.
2. Free and Premium differ only in the view. The browser flag is `localStorage.greenfieldPremium = "1"`. Mark parts with `data-premium` or `data-free`, and use `isPremium()` in scripts. The snapshot is public, so this is not a security control.
3. Keep the design, and make it work at 390 px width, in light and dark, with a keyboard, and in print.

**Safety**
1. No secrets in the repository. The page's security policy (`public/_headers`) allows only its own scripts.
2. Ask the owner before you publish the site, change the live database, delete data, or change Cloudflare or DNS settings.

## Conventions

- TypeScript in strict mode, with tabs. The formatter decides the style.
- Put a new test beside the related ones in `cloudflare/test/`. Tests share one database in a file, so clear the rows that you add.
- Never edit a migration that is already applied. Add the next number, for example `0005_name.sql`. `0002_seed.sql` is generated.
- All dates use Malaysia time. Use `malaysiaDate()`.
- The Cloudflare Free plan limits the requests in one run to 50. That is why the daily run has parts.
- Text on the page and in documents: short sentences, simple words, active voice.
- Use a branch and a pull request for each change. Say what you tested and what you did not test.

## Common tasks

- **Add a news feed:** add it to `NEWS_SOURCES` in `src/sources/news.ts`.
- **Add an employer:** check its robots.txt, then add it to `EMPLOYERS` in `src/sources/jobs.ts`. The readers know Workday, SuccessFactors and SmartRecruiters sites.
- **Hide a wrong AI entry:** see the SQL in [`cloudflare/README.md`](cloudflare/README.md).
- **Release:** change `VERSION` and the version table in `README.md`, then run `gh release create vX.Y.Z`.

More detail: [`README.md`](README.md) for the overview, [`cloudflare/README.md`](cloudflare/README.md) for operation and leads.

If the code and this file disagree, trust the code, and correct this file in the same pull request.
