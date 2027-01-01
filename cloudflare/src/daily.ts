import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { malaysiaDate } from "./match.ts";
import {
	ARTICLES_PER_RUN,
	finishRun,
	logSource,
	pendingArticles,
	readArticle,
	readEmployer,
	readFeed,
	startRun,
} from "./pipeline.ts";
import { publishSnapshot } from "./snapshot.ts";
import { EMPLOYERS, REFUSED } from "./sources/jobs.ts";
import type { Employer, System } from "./sources/jobs.ts";
import { NEWS_SOURCES } from "./sources/news.ts";

/**
 * The schedule starts this Workflow once per day, without parameters. It runs in linked parts,
 * because the Free plan allows 50 web requests in one run: the news first, then a few employers at a time.
 */
export type DailyParams = {
	part?: "news" | "jobs";
	/** Default: today's date in Malaysia. A second run with the same key stops. */
	runKey?: string;
	/** Older feed pages to read. Used once, for the first import. */
	pages?: number;
	articles?: number;
	counts?: { updates: number; projects: number };
	/** Position in the employer list. Each run reads a few employers, because of the request limit. */
	from?: number;
	/** Systems that refused automated reading today. Their other sites are left alone. */
	refused?: Array<System>;
};

const EMPLOYERS_PER_RUN = 3;
const MAX_AI_FAILURES = 3;
/** Career sites are shared systems, so the reader is slow on purpose. */
const JOB_PAUSE = "20 seconds";
const JOB_RETRY = { retries: { limit: 1, delay: "1 minute" }, timeout: "1 minute" } as const;
const RETRY = {
	retries: { limit: 2, delay: "20 seconds", backoff: "exponential" },
	timeout: "3 minutes",
} as const;

export class DailyUpdate extends WorkflowEntrypoint<Env, DailyParams | string | undefined> {
	override async run(
		event: Readonly<WorkflowEvent<DailyParams | string | undefined>>,
		step: WorkflowStep,
	): Promise<string> {
		// The command line sends the parameters as text.
		const params: DailyParams =
			typeof event.payload === "string"
				? (JSON.parse(event.payload) as DailyParams)
				: (event.payload ?? {});
		const now = event.timestamp;
		const today = malaysiaDate(now);
		const runKey = params.runKey ?? today;
		const db = this.env.DB;

		if (params.part === "jobs") {
			const from = params.from ?? 0;
			const to = from + EMPLOYERS_PER_RUN;
			// Each day starts with another employer, so all get their turn if the reading stops early.
			const turn = Math.floor(Date.parse(today) / 86_400_000) % EMPLOYERS.length;
			const order = [...EMPLOYERS.slice(turn), ...EMPLOYERS.slice(0, turn)];
			const refused = [...(params.refused ?? [])];
			for (const employer of order.slice(from, to)) {
				if (refused.includes(employer.system)) {
					await step.do(`log ${employer.name} not read`, () =>
						logSource(db, employer.name, "jobs", today, {
							error: "Not read: a site of the same system refused",
						}),
					);
				} else if (!(await this.#employer(step, employer, now, today))) {
					refused.push(employer.system);
				}
			}
			if (to >= order.length) {
				return this.#finish(step, runKey, params.counts);
			}
			await this.#next(step, { ...params, from: to, runKey, refused }, now);
			return "jobs read";
		}

		const first = await step.do("start", () => startRun(db, runKey, event.instanceId, now));
		if (!first) {
			return `skipped: ${runKey} already has a run`;
		}

		for (const source of NEWS_SOURCES) {
			const pages = source.pages ? (params.pages ?? 1) : 1;
			for (let page = 1; page <= pages; page++) {
				await this.#source(
					step,
					source.name,
					"news",
					today,
					() => readFeed(db, source, page, today),
					page,
				);
			}
		}

		const counts = { updates: 0, projects: 0 };
		const urls = await step.do("list new articles", () =>
			pendingArticles(db, params.articles ?? ARTICLES_PER_RUN),
		);
		// One at a time and oldest first, so a new project exists before its later news.
		let failures = 0;
		let lastError: unknown;
		for (const url of urls.toReversed()) {
			try {
				const result = await step.do(`read ${url}`.slice(0, 250), RETRY, () =>
					readArticle(this.env, url, today),
				);
				if (result.state === "used") {
					counts.updates++;
				}
				if (result.isNew) {
					counts.projects++;
				}
				failures = 0;
			} catch (error) {
				console.error("Article not read", url, String(error));
				lastError = error;
				// One failure is the article. Three in a row mean no AI today, for example at the free daily limit.
				if (++failures === MAX_AI_FAILURES) {
					break;
				}
			}
		}
		// The articles that were not read wait for the next run.
		await step.do("log AI", () =>
			logSource(
				db,
				"AI reader",
				"news",
				today,
				failures === 0 ? { items: urls.length } : { error: lastError },
			),
		);
		await this.#next(step, { part: "jobs", runKey, counts }, now);
		return `news read: ${counts.updates} updates, ${counts.projects} new projects`;
	}

	/** Read one source. A failure is logged and does not stop the other sources. */
	async #source(
		step: WorkflowStep,
		name: string,
		kind: "news",
		today: string,
		read: () => Promise<number>,
		page = 1,
	): Promise<void> {
		try {
			const items = await step.do(`${name} page ${page}`, RETRY, read);
			await step.do(`log ${name} page ${page}`, () =>
				logSource(this.env.DB, name, kind, today, { items }),
			);
		} catch (error) {
			console.error("Source failed", name, String(error));
			await step.do(`log failure ${name} page ${page}`, () =>
				logSource(this.env.DB, name, kind, today, { error }),
			);
		}
	}

	async #finish(
		step: WorkflowStep,
		runKey: string,
		counts = { updates: 0, projects: 0 },
	): Promise<string> {
		await step.do("finish", async () => {
			await finishRun(this.env.DB, runKey, new Date(), counts);
			await publishSnapshot(this.env.DB, new Date());
		});
		return "finished";
	}

	/** Read one employer. The answer is false if its career site refuses automated reading. */
	async #employer(
		step: WorkflowStep,
		employer: Employer,
		now: Date,
		today: string,
	): Promise<boolean> {
		try {
			const items = await readEmployer(this.env.DB, employer, now, today, async (name, read) => {
				await step.sleep(`pause before ${name}`, JOB_PAUSE);
				return step.do(name, JOB_RETRY, read);
			});
			await step.do(`log ${employer.name}`, () =>
				logSource(this.env.DB, employer.name, "jobs", today, { items }),
			);
			return true;
		} catch (error) {
			console.error("Employer failed", employer.name, String(error));
			await step.do(`log failure ${employer.name}`, () =>
				logSource(this.env.DB, employer.name, "jobs", today, { error }),
			);
			return !String(error).includes(REFUSED);
		}
	}

	/** Publish what is ready, then start the next part as its own run. */
	async #next(step: WorkflowStep, params: DailyParams, now: Date): Promise<void> {
		await step.do("publish", () => publishSnapshot(this.env.DB, new Date()));
		await step.do(`start ${params.part}`, async () => {
			await this.env.DAILY.create({
				id: `${params.runKey}-${params.part}-${params.from ?? 0}-${now.getTime()}`,
				params,
			});
		});
	}
}
