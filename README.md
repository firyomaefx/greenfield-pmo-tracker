# Greenfield Factory Project Tracker

New factories and project progress in **Kulim, Batu Kawan and Bayan Lepas**, and open jobs across **northern Malaysia**.
The tracker is free to use. It updates itself once per day.

### [Open the live tracker → greenfield.duitpoket.fun](https://greenfield.duitpoket.fun)

[![Greenfield Factory Project Tracker: new factories, project progress and open jobs](cloudflare/public/preview.png)](https://greenfield.duitpoket.fun)

## What you can do

- **Find jobs.** Search open jobs by title, employer, type and area.
- **Follow projects.** See 20 original factory projects, and new projects that the tracker finds in the news.
- **Read progress.** See dated updates from public news sources.
- **Review risks.** Use the risk register and the action checklist.

## Free and Premium

Nobody pays. A short survey and a LinkedIn follow unlock Premium in your browser.

| Part | Free | Premium |
| --- | --- | --- |
| Jobs | Search, filters and the first 8 results | All results and CSV download |
| Projects | Company, area, sector and phase | Investment, jobs, milestones, news and source |
| Updates | Headlines | Full text and source |
| Risks and actions | – | Risk register and checklist |
| Download and print | – | CSV, Print / Save PDF |

The survey asks for contact and career details, and a resume. The answers are stored privately. They are not in this repository or in the public data.

## How it works

```mermaid
flowchart LR
    A["Daily run<br/>06:00 Malaysia time"] --> B["News feeds"]
    A --> C["Employer career pages"]
    B --> D["AI reads each article"]
    D --> E["Code checks the quote,<br/>company, area and numbers"]
    C --> F["Database"]
    E --> F
    F --> G["Public page"]
```

1. The run reads four news feeds and the career pages of 21 employers.
2. An AI model reads each relevant article and returns facts.
3. Code rejects a fact if the article does not support it.
4. The run saves the new data, and the page shows it.

The 20 original projects never change. Entries that the AI adds have the "Auto-detected" label.

## Limits

- AI entries can contain errors. Check the source before you use a fact.
- Some employer sites refuse automated reading. The tracker does not go around these checks, so it does not show every job.
- Many adverts state only "Penang". The page then shows "Penang, site not stated".

## Technology

Everything runs on Cloudflare: Workers, Static Assets, D1, R2, Workflows and Workers AI. The code is TypeScript.

The code is in [`cloudflare/`](cloudflare). To run it on your computer, you need Node.js 22.19 or later in version 22, 24.11 or later in version 24, or 26 and later:

```sh
git clone https://github.com/firyomaefx/greenfield-pmo-tracker.git
cd greenfield-pmo-tracker/cloudflare
npm install
npm test
npm run dev
```

See [`cloudflare/README.md`](cloudflare/README.md) for the design, the commands and the setup.
AI coding tools can read [`AGENTS.md`](AGENTS.md) for the context and the rules.

## Versions

| Version | Date | Change |
| --- | --- | --- |
| [2.0.0](https://github.com/firyomaefx/greenfield-pmo-tracker/releases/tag/v2.0.0) | January 2027 | New tracker on Cloudflare, with daily updates, jobs and a new design |
| [1.x](https://github.com/firyomaefx/greenfield-pmo-tracker/releases) | May 2026 to January 2027 | First version, on Streamlit and Supabase |

The files outside `cloudflare/` belong to version 1. That version is not maintained, and its data pipeline is off. Its instructions are in the [version 1.1.4 README](https://github.com/firyomaefx/greenfield-pmo-tracker/blob/v1.1.4/README.md).

## Author

Made by Mohamad Firdaus Daud. If this tracker helps you, **[follow me on LinkedIn](https://www.linkedin.com/in/firdausdaud-mfg)** and share it with a friend.
