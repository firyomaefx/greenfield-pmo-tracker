# Greenfield Factory Project Tracker on Cloudflare

A public page for new factories and project progress in Kulim, Batu Kawan and Bayan Lepas, and for open jobs across northern Malaysia.
It updates itself once per day at 06:00 Malaysia time.

Live page: https://greenfield.duitpoket.fun

## How it works

| Part                                            | Use                                             |
| ----------------------------------------------- | ----------------------------------------------- |
| Static Assets (`index.html`, `web/`, `public/`) | The page                                        |
| D1 (`migrations/`)                              | Projects, updates, jobs and run log             |
| Workflow (`src/daily.ts`)                       | The daily run, in linked parts: news, then jobs |
| Workers AI (`src/extract.ts`)                   | Reads news articles and returns facts           |

1. The run reads four news feeds and the career pages of 21 employers.
2. The AI reads each new article that names a tracked company, or a zone and a factory word.
3. Code rejects an AI answer if its quote, company, zone or numbers are not in the article.
4. The run adds a dated update, or a new project with the "Auto-detected" label.
5. The run saves one JSON snapshot. The page reads only that snapshot.

The 20 original projects never change. The AI only adds entries beside them.
A source that fails keeps its old data, and the page footer shows its last good date.
If a career site refuses automated reading, the run leaves all sites of the same system (Workday, SuccessFactors or SmartRecruiters) alone for that day. It does not try to go around the check.
The run reads only pages that the robots.txt file of each site allows.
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
- A job gets an area only from its advert: the stated place, the postcode, or a site name in the text.
- Many adverts state only "Penang". The page then shows "Penang, site not stated".
- Karangan is in the Kulim district, so its jobs are in the Kulim area.
- Google Jobs has no official API. The page has buttons that open a Google jobs search.
- Some networks block `workers.dev` addresses, so share the address above.

## Free and Premium

- A first visit is Free. A valid survey turns on Premium in that browser only (`localStorage`, key `greenfieldPremium`).
- This gate only selects the view. The snapshot is public, so the gate does not protect data.
- Nobody pays. The survey is the only way to unlock Premium.
- The page cannot check a LinkedIn follow. Compare the saved profile address with your followers.

### Leads (personal data)

`POST /api/leads` saves the survey in the D1 table `leads`. It saves the resume in the private R2 bucket `greenfield-resumes`. No route reads them back. Do not turn on public access for this bucket, and do not add lead data to the snapshot.

- **Read:** open the Cloudflare dashboard, then D1, `greenfieldtracker`, Console: `SELECT * FROM leads ORDER BY created_at DESC;`. The column `resume_key` is the file name in the R2 bucket.
- **Delete or unsubscribe:** first delete the file with the `resume_key` name in R2. Then run `DELETE FROM leads WHERE email = '...';`.
- **Limits:** 5 tries per minute from one address, 300 leads per day, 5 MB for each resume.

A new installation needs the bucket before the first deploy: `npx cf r2 buckets create --name greenfield-resumes`.
