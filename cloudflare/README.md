# Greenfield Factory Project Tracker on Cloudflare

A public page for new factories, project progress and open jobs in Kulim, Batu Kawan and Bayan Lepas.
It updates itself once per day at 06:00 Malaysia time.

Live page: https://greenfieldtracker.ipo-hunter.workers.dev

## How it works

| Part                                            | Use                                             |
| ----------------------------------------------- | ----------------------------------------------- |
| Static Assets (`index.html`, `web/`, `public/`) | The page                                        |
| D1 (`migrations/`)                              | Projects, updates, jobs and run log             |
| Workflow (`src/daily.ts`)                       | The daily run, in linked parts: news, then jobs |
| Workers AI (`src/extract.ts`)                   | Reads news articles and returns facts           |

1. The run reads four news feeds and the career pages of twelve employers.
2. The AI reads each new article that names a tracked company, or a zone and a factory word.
3. Code rejects an AI answer if its quote, company, zone or numbers are not in the article.
4. The run adds a dated update, or a new project with the "Auto-detected" label.
5. The run saves one JSON snapshot. The page reads only that snapshot.

The 20 original projects never change. The AI only adds entries beside them.
A source that fails keeps its old data, and the page footer shows its last good date.
If a career site refuses automated reading, the run stops reading jobs for that day. It does not try to go around the check.
A job that no run confirmed for seven days disappears from the page.

## Commands

```sh
npm install
npm test            # tests
npm run check       # format, lint and types
npm run dev         # local page and database
npm run deploy      # publish
npx cf d1 migrations apply <database-id>   # after a new migration
```

To hide a wrong AI entry, run this SQL on the D1 database. The page changes after the next daily run:

```sql
UPDATE updates SET hidden = 1 WHERE url = '<article address>';
```

## Limits

- Employer feeds are public but not documented, so they can change or refuse automated reading.
- Most adverts state only "Penang". The page then shows "Penang, site not stated".
- Google Jobs has no official API. The page has buttons that open a Google jobs search.
- Some networks block `workers.dev` addresses. A custom domain prevents this.
