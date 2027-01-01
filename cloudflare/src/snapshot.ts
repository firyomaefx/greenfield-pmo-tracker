import { malaysiaDate } from "./match.ts";

/** Build the one JSON document that the page reads, and store it. */
export async function publishSnapshot(db: D1Database, now: Date): Promise<void> {
	const [projects, milestones, updates, jobs, sources, run] = (await db.batch([
		db.prepare(
			`SELECT id, slug, name, location, location_verified AS verified, sector, status, phase, investment, jobs_estimate AS jobs, baseline_news AS news, origin, detected_on AS detectedOn
			 FROM projects WHERE hidden = 0 ORDER BY origin DESC, sort_order, detected_on DESC, id`,
		),
		db.prepare(
			"SELECT project_id AS projectId, name, target_date AS target, actual_date AS actual, status FROM milestones ORDER BY project_id, sort_order",
		),
		db.prepare(
			`SELECT u.project_id AS projectId, u.origin, u.headline, u.summary, u.investment, u.jobs, u.source, u.url, u.published_at AS date, u.detected_on AS detectedOn
			 FROM updates u JOIN projects p ON p.id = u.project_id WHERE u.hidden = 0 AND p.hidden = 0 ORDER BY u.published_at DESC, u.id DESC LIMIT 400`,
		),
		// A job that no reading confirmed for seven days is not shown.
		db
			.prepare(
				"SELECT employer, title, url, zone, category, posted_on AS postedOn, first_seen AS firstSeen FROM jobs WHERE open = 1 AND last_seen >= ? ORDER BY posted_on IS NULL, posted_on DESC, employer, title LIMIT 1200",
			)
			.bind(malaysiaDate(new Date(now.getTime() - 7 * 86_400_000))),
		db.prepare(
			"SELECT name, kind, last_ok AS lastOk, error IS NOT NULL AS failed FROM sources ORDER BY kind DESC, name",
		),
		db.prepare(
			"SELECT finished_at AS finishedAt FROM runs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1",
		),
	])) as [D1Result, D1Result, D1Result, D1Result, D1Result, D1Result<{ finishedAt: string }>];

	const json = JSON.stringify({
		createdAt: now.toISOString(),
		today: malaysiaDate(now),
		updatedAt: run.results[0]?.finishedAt ?? null,
		projects: projects.results,
		milestones: milestones.results,
		updates: updates.results,
		jobs: jobs.results,
		sources: sources.results,
	});
	await db
		.prepare(
			"INSERT INTO snapshot (id, created_at, json) VALUES (1, ?1, ?2) ON CONFLICT (id) DO UPDATE SET created_at = ?1, json = ?2",
		)
		.bind(now.toISOString(), json)
		.run();
}
