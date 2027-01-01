// The work of the daily run. Each function is one Workflow step, so each can fail and retry alone.
import { askModel, BadAnswer, MODEL, verify } from "./extract.ts";
import type { Extraction } from "./extract.ts";
import { isCandidate, slugify } from "./match.ts";
import { fetchJobs } from "./sources/jobs.ts";
import type { Employer, Job } from "./sources/jobs.ts";
import { articleText, fetchText, NEWS_SOURCES, parseFeed } from "./sources/news.ts";
import type { NewsSource } from "./sources/news.ts";

export const ARTICLES_PER_RUN = 15;
const MAX_ATTEMPTS = 3;
const MAX_ARTICLE_AGE_DAYS = 400;

const message = (error: unknown): string =>
	(error instanceof Error ? error.message : String(error)).slice(0, 200);

/** Returns false if this date already has a run. A retry of the same run returns true. */
export async function startRun(
	db: D1Database,
	runKey: string,
	instanceId: string,
	now: Date,
): Promise<boolean> {
	await db
		.prepare("INSERT OR IGNORE INTO runs (run_key, instance_id, started_at) VALUES (?, ?, ?)")
		.bind(runKey, instanceId, now.toISOString())
		.run();
	const owner = await db
		.prepare("SELECT instance_id FROM runs WHERE run_key = ?")
		.bind(runKey)
		.first<string>("instance_id");
	return owner === instanceId;
}

export async function logSource(
	db: D1Database,
	name: string,
	kind: "news" | "jobs",
	today: string,
	result: { items: number } | { error: unknown },
): Promise<void> {
	const failed = "error" in result;
	await db
		.prepare(
			`INSERT INTO sources (name, kind, last_try, last_ok, items, error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
			 ON CONFLICT (name) DO UPDATE SET last_try = ?3, last_ok = COALESCE(?4, last_ok), items = CASE WHEN ?4 IS NULL THEN items ELSE ?5 END, error = ?6`,
		)
		.bind(
			name,
			kind,
			today,
			failed ? null : today,
			failed ? 0 : result.items,
			failed ? message(result.error) : null,
		)
		.run();
}

async function projectNames(db: D1Database): Promise<Array<string>> {
	const { results } = await db
		.prepare("SELECT name FROM projects ORDER BY sort_order, id")
		.all<{ name: string }>();
	return results.map((row) => row.name);
}

/** Read one feed page and queue the articles that can matter. Returns the number of new articles. */
export async function readFeed(
	db: D1Database,
	source: NewsSource,
	page: number,
	today: string,
): Promise<number> {
	const url = page > 1 ? `${source.feed}?paged=${page}` : source.feed;
	const articles = parseFeed(await fetchText(url));
	if (articles.length === 0) {
		throw new Error("The feed has no articles");
	}

	const urls = JSON.stringify(articles.map((article) => article.url));
	const [seen, names] = await Promise.all([
		db
			.prepare("SELECT url FROM articles WHERE url IN (SELECT value FROM json_each(?))")
			.bind(urls)
			.all<{ url: string }>(),
		projectNames(db),
	]);
	const known = new Set(seen.results.map((row) => row.url));
	const oldest = new Date(Date.parse(today) - MAX_ARTICLE_AGE_DAYS * 86_400_000)
		.toISOString()
		.slice(0, 10);

	const rows = articles
		.filter((article) => !known.has(article.url))
		.map((article) => {
			const body = articleText(article.html);
			const wanted =
				(article.publishedOn ?? today) >= oldest &&
				isCandidate(`${article.title}\n${body}`, source.local, names);
			return [
				article.url,
				article.title,
				source.name,
				article.publishedOn,
				wanted ? body : null,
				wanted ? "pending" : "ignored",
				today,
			];
		});
	if (rows.length > 0) {
		await db
			.prepare(
				`INSERT OR IGNORE INTO articles (url, title, source, published_at, body, state, seen_on)
				 SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6 FROM json_each(?)`,
			)
			.bind(JSON.stringify(rows))
			.run();
	}
	return rows.length;
}

export async function pendingArticles(db: D1Database, limit: number): Promise<Array<string>> {
	const { results } = await db
		.prepare("SELECT url FROM articles WHERE state = 'pending' ORDER BY published_at DESC LIMIT ?")
		.bind(limit)
		.all<{ url: string }>();
	return results.map((row) => row.url);
}

export type ArticleResult = { state: "used" | "rejected"; isNew: boolean; reason: string | null };
type Ask = (title: string, body: string, tracked: ReadonlyArray<string>) => Promise<Extraction>;

/** Let the AI read one article, check the answer, and save it. */
export async function readArticle(
	env: { DB: D1Database; AI: Ai },
	url: string,
	today: string,
	ask?: Ask,
): Promise<ArticleResult> {
	const db = env.DB;
	const article = await db
		.prepare(
			"SELECT title, source, published_at, body FROM articles WHERE url = ? AND state = 'pending'",
		)
		.bind(url)
		.first<{ title: string; source: string; published_at: string | null; body: string }>();
	if (!article) {
		return { state: "rejected", isNew: false, reason: "already read" };
	}
	const names = await projectNames(db);

	let answer: Extraction;
	try {
		answer = await (ask
			? ask(article.title, article.body, names)
			: askModel(env.AI, MODEL, article.title, article.body, names));
	} catch (error) {
		// No AI service today: the article waits, and its attempts do not change.
		if (!(error instanceof BadAnswer)) {
			throw error;
		}
		// Count a bad answer, so one unreadable article cannot block the queue for ever.
		await db
			.prepare(
				"UPDATE articles SET attempts = attempts + 1, reason = ?2, state = CASE WHEN attempts + 1 >= ?3 THEN 'rejected' ELSE 'pending' END WHERE url = ?1",
			)
			.bind(url, `AI error: ${message(error)}`, MAX_ATTEMPTS)
			.run();
		return { state: "rejected", isNew: false, reason: `AI error: ${message(error)}` };
	}

	const verdict = verify(answer, article.title, article.body, names);
	if (!verdict.ok) {
		await db
			.prepare("UPDATE articles SET state = 'rejected', reason = ?2, body = NULL WHERE url = ?1")
			.bind(url, verdict.reason)
			.run();
		return { state: "rejected", isNew: false, reason: verdict.reason };
	}

	const { item, project, isNew, zone } = verdict;
	const statements: Array<D1PreparedStatement> = [];
	if (isNew) {
		// Insert only. This statement cannot change one of the original projects.
		statements.push(
			db
				.prepare(
					`INSERT OR IGNORE INTO projects (slug, name, location, location_verified, sector, status, phase, investment, jobs_estimate, baseline_news, origin, detected_on)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?)`,
				)
				.bind(
					slugify(project),
					project,
					zone,
					zone === "Penang" ? 0 : 1,
					item.sector || "Not stated",
					item.status,
					item.status,
					item.investment,
					item.jobs,
					item.summary,
					today,
				),
		);
	}
	statements.push(
		db
			.prepare(
				`INSERT OR IGNORE INTO updates (project_id, origin, headline, summary, evidence, investment, jobs, source, url, published_at, detected_on)
				 SELECT id, 'auto', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM projects WHERE slug = ?1`,
			)
			.bind(
				slugify(project),
				item.headline,
				item.summary,
				item.evidence,
				item.investment,
				item.jobs,
				article.source,
				url,
				article.published_at ?? today,
				today,
			),
		db
			.prepare("UPDATE articles SET state = 'used', reason = NULL, body = NULL WHERE url = ?")
			.bind(url),
	);
	await db.batch(statements);
	return { state: "used", isNew, reason: null };
}

async function saveJobs(
	db: D1Database,
	employer: string,
	jobs: Array<Job>,
	today: string,
): Promise<void> {
	if (jobs.length === 0) {
		return;
	}
	const rows = jobs.map((job) => [
		job.extId,
		job.title,
		job.url,
		job.location,
		job.zone,
		job.category,
		job.postedOn,
	]);
	await db
		.prepare(
			`INSERT INTO jobs (employer, ext_id, title, url, location, zone, category, posted_on, first_seen, last_seen)
			 SELECT ?1, value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, ?3, ?3 FROM json_each(?2) WHERE true
			 ON CONFLICT (employer, ext_id) DO UPDATE SET
			   title = excluded.title, url = excluded.url, last_seen = excluded.last_seen, open = 1,
			   posted_on = COALESCE(jobs.posted_on, excluded.posted_on)`,
		)
		.bind(employer, JSON.stringify(rows), today)
		.run();
}

/**
 * Read all result pages of one employer, and close old openings only after every page was read.
 * `eachPage` lets the Workflow make one step, with a pause, from each page.
 */
export async function readEmployer(
	db: D1Database,
	employer: Employer,
	now: Date,
	today: string,
	eachPage: (
		name: string,
		read: () => Promise<{ found: number; next: Array<string> }>,
	) => Promise<{ found: number; next: Array<string> }> = (_name, read) => read(),
): Promise<number> {
	let found = 0;
	for (const term of employer.terms) {
		const cursors = [""];
		for (let page = 1; cursors.length > 0; page++) {
			const cursor = cursors.shift() ?? "";
			const result = await eachPage(`${employer.name} ${term} page ${page}`, async () => {
				const { jobs, next } = await fetchJobs(employer, term, cursor, now);
				await saveJobs(db, employer.name, jobs, today);
				return { found: jobs.length, next };
			});
			found += result.found;
			cursors.push(...result.next);
		}
	}
	await db
		.prepare("UPDATE jobs SET open = 0 WHERE employer = ? AND open = 1 AND last_seen < ?")
		.bind(employer.name, today)
		.run();
	return found;
}

export async function finishRun(
	db: D1Database,
	runKey: string,
	now: Date,
	counts: { updates: number; projects: number },
): Promise<void> {
	await db
		.prepare(
			"UPDATE runs SET finished_at = ?2, new_updates = ?3, new_projects = ?4 WHERE run_key = ?1",
		)
		.bind(runKey, now.toISOString(), counts.updates, counts.projects)
		.run();
}

export { NEWS_SOURCES };
