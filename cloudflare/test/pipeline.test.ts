import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { BadAnswer, readAnswer } from "../src/extract.ts";
import type { Extraction } from "../src/extract.ts";
import {
	logSource,
	pendingArticles,
	readArticle,
	readEmployer,
	readFeed,
	startRun,
} from "../src/pipeline.ts";
import { publishSnapshot } from "../src/snapshot.ts";
import { EMPLOYERS } from "../src/sources/jobs.ts";
import { NEWS_SOURCES } from "../src/sources/news.ts";

const DB = env.DB;
const today = "2027-01-01";
const now = new Date("2027-01-01T04:00:00Z");
const [investPenang] = NEWS_SOURCES;
const [medtronic] = EMPLOYERS;
if (!investPenang || !medtronic) {
	throw new Error("no sources");
}

const evidence = "Ferrotec opened its second plant in Kulim and plans more than 1,000 jobs.";
const feed = (items: Array<[string, string, string]>): string =>
	`<rss>${items.map(([url, title, body]) => `<item><title>${title}</title><link>${url}</link><pubDate>Thu, 31 Dec 2026 01:00:00 +0000</pubDate><content:encoded><![CDATA[<p>${body}</p>]]></content:encoded></item>`).join("")}</rss>`;
const answer = (change: Partial<Extraction>): Extraction => ({
	kind: "progress",
	company: "Ferrotec",
	zone: "Kulim",
	sector: "Components",
	status: "Operational",
	headline: "Ferrotec opens second Kulim plant",
	summary: "The plant is open.",
	investment: null,
	jobs: 1000,
	evidence,
	...change,
});
const coreRows = async (): Promise<string> => {
	const rows = await DB.batch([
		DB.prepare("SELECT * FROM projects WHERE origin = 'core' ORDER BY id"),
		DB.prepare("SELECT * FROM milestones ORDER BY id"),
		DB.prepare("SELECT * FROM updates WHERE origin = 'core' ORDER BY id"),
	]);
	return JSON.stringify(rows.map((row) => row.results));
};
const count = (table: string): Promise<number | null> =>
	DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n");

beforeEach(async () => {
	await DB.batch(
		[
			"DELETE FROM updates WHERE origin = 'auto'",
			"DELETE FROM projects WHERE origin = 'auto'",
			"DELETE FROM articles",
			"DELETE FROM jobs",
			"DELETE FROM runs",
			"DELETE FROM sources",
			"DELETE FROM snapshot",
		].map((sql) => DB.prepare(sql)),
	);
});
afterEach(() => vi.unstubAllGlobals());

describe("news", () => {
	it("adds progress and a new project, changes no original fact, and adds nothing on a second read", async () => {
		const before = await coreRows();
		const acme = "Acme Sdn. Bhd. will build a new factory in Batu Kawan for advanced parts.";
		vi.stubGlobal(
			"fetch",
			async () =>
				new Response(
					feed([
						["https://n.test/1", "Ferrotec opens", evidence],
						["https://n.test/2", "Acme builds", acme],
						["https://n.test/3", "Holiday notice", "Our office is closed."],
					]),
				),
		);
		expect(await readFeed(DB, investPenang, 1, today)).toBe(3);

		const urls = await pendingArticles(DB, 15);
		for (const url of urls) {
			await readArticle(env, url, today, async (title) =>
				title.startsWith("Acme")
					? answer({
							kind: "new_project",
							company: "Acme Sdn. Bhd.",
							zone: "Batu Kawan",
							headline: "Acme builds factory",
							summary: "Acme plans a factory.",
							jobs: null,
							evidence: acme,
						})
					: answer({}),
			);
		}
		expect(
			await DB.prepare("SELECT name, location, origin FROM projects WHERE origin = 'auto'")
				.all()
				.then((r) => r.results),
		).toEqual([{ name: "Acme", location: "Batu Kawan", origin: "auto" }]);
		expect(
			await DB.prepare(
				"SELECT p.name FROM updates u JOIN projects p ON p.id = u.project_id WHERE u.origin = 'auto' ORDER BY p.name",
			)
				.all()
				.then((r) => r.results),
		).toEqual([{ name: "Acme" }, { name: "Ferrotec" }]);

		expect(await readFeed(DB, investPenang, 1, today)).toBe(0);
		expect(await pendingArticles(DB, 15)).toEqual([]);
		expect(await coreRows()).toBe(before);
	});

	it("saves nothing when the AI invents facts", async () => {
		vi.stubGlobal(
			"fetch",
			async () => new Response(feed([["https://n.test/1", "Ferrotec opens", evidence]])),
		);
		await readFeed(DB, investPenang, 1, today);
		const before = await count("updates");
		expect(
			await readArticle(env, "https://n.test/1", today, async () =>
				answer({ investment: "RM 9 billion" }),
			),
		).toMatchObject({ state: "rejected" });
		expect(await count("updates")).toBe(before);
	});

	it("treats an answer with the wrong format as a bad answer", () => {
		expect(() => readAnswer({ response: { kind: "new_project", company: 5 } })).toThrow(BadAnswer);
		expect(() => readAnswer({ response: '{"kind":"new_project","jobs":"many"}' })).toThrow(
			BadAnswer,
		);
		expect(() => readAnswer({ response: "null" })).toThrow(BadAnswer);
		expect(readAnswer({ response: { kind: "none", jobs: null } })).toMatchObject({ kind: "none" });
	});

	it("gives up after three bad answers, but waits without a limit when the AI is not available", async () => {
		vi.stubGlobal(
			"fetch",
			async () => new Response(feed([["https://n.test/1", "Ferrotec opens", evidence]])),
		);
		await readFeed(DB, investPenang, 1, today);
		for (let day = 0; day < 5; day++) {
			await expect(
				readArticle(env, "https://n.test/1", today, async () => {
					throw new Error("daily limit");
				}),
			).rejects.toThrow("daily limit");
		}
		const bad = async (): Promise<Extraction> => {
			throw new BadAnswer("no JSON");
		};
		await readArticle(env, "https://n.test/1", today, bad);
		await readArticle(env, "https://n.test/1", today, bad);
		expect(await pendingArticles(DB, 15)).toHaveLength(1);
		await readArticle(env, "https://n.test/1", today, bad);
		expect(await pendingArticles(DB, 15)).toHaveLength(0);
	});

	it("keeps the last good date when a source fails", async () => {
		await logSource(DB, "MIDA", "news", "2026-12-31", { items: 4 });
		await logSource(DB, "MIDA", "news", today, { error: new Error("HTTP 500") });
		expect(await DB.prepare("SELECT last_try, last_ok, items, error FROM sources").first()).toEqual(
			{ last_try: today, last_ok: "2026-12-31", items: 4, error: "HTTP 500" },
		);
	});
});

describe("jobs", () => {
	const page = (ids: Array<string>): Response =>
		Response.json({
			jobPostings: ids.map((id) => ({
				title: `Engineer ${id}`,
				externalPath: `/job/Kulim-Kedah-Malaysia/${id}`,
				locationsText: "Kulim, Kedah, Malaysia",
				postedOn: "Posted Today",
				bulletFields: [id],
			})),
		});
	const open = async (): Promise<Array<unknown>> =>
		(
			await DB.prepare("SELECT ext_id FROM jobs WHERE open = 1 ORDER BY ext_id").all<{
				ext_id: string;
			}>()
		).results.map((row) => row.ext_id);

	it("adds new jobs, closes missing ones, and opens a job that returns", async () => {
		vi.stubGlobal("fetch", async () => page(["A", "B"]));
		await readEmployer(DB, medtronic, now, today);
		vi.stubGlobal("fetch", async () => page(["B", "C"]));
		await readEmployer(DB, medtronic, now, "2027-01-02");
		expect(await open()).toEqual(["B", "C"]);
		vi.stubGlobal("fetch", async () => page(["A"]));
		await readEmployer(DB, medtronic, now, "2027-01-03");
		expect(await open()).toEqual(["A"]);
		expect(await count("jobs")).toBe(3);
	});

	it("follows the pages of a SmartRecruiters site, and only its own links", async () => {
		const site = EMPLOYERS.find((item) => item.system === "smartrecruiters");
		if (!site) {
			throw new Error("no employer");
		}
		const item = (id: number): string =>
			`<li class="opening-job job"><a href="https://jobs.smartrecruiters.com/A/${id}-x"><h4 class="job-title">Buyer</h4><span class="spl-me-1">Bayan Lepas, Malaysia</span></a></li>`;
		const more = (path: string): string =>
			`<a data-more="${path}/api/more" href="?page=0&amp;department=7">`;
		const read: Array<string> = [];
		vi.stubGlobal("fetch", async (url: string) => {
			read.push(url.replace(site.host, ""));
			return new Response(
				url.includes("/api/more")
					? url.includes("page=0")
						? item(1) + item(2)
						: ""
					: `<div class="js-openings">${item(1)}${more(`/${site.site}`)}${more("/Other")}</div>`,
			);
		});
		await readEmployer(DB, site, now, today);
		expect(await open()).toEqual(["1", "2"]);
		expect(read.slice(1)).toEqual([
			`/${site.site}/api/more?page=0&department=7`,
			`/${site.site}/api/more?page=1&department=7`,
		]);
	});

	it.each([
		["the site refuses automated reading", () => new Response("check", { status: 429 })],
		["the site is down", () => new Response("no", { status: 500 })],
		["the format changed", () => Response.json({ items: [] })],
	])("closes no job when %s", async (_name, reply) => {
		vi.stubGlobal("fetch", async () => page(["A", "B"]));
		await readEmployer(DB, medtronic, now, today);
		vi.stubGlobal("fetch", async () => reply());
		await expect(readEmployer(DB, medtronic, now, "2027-01-02")).rejects.toThrow();
		expect(await open()).toEqual(["A", "B"]);
	});
});

describe("runs and the public API", () => {
	it("allows one run per date, and a retry of the same run", async () => {
		expect(await startRun(DB, today, "one", now)).toBe(true);
		expect(await startRun(DB, today, "one", now)).toBe(true);
		expect(await startRun(DB, today, "two", now)).toBe(false);
	});

	it("serves the original totals", async () => {
		await publishSnapshot(DB, now);
		const response = await exports.default.fetch("https://site.test/api/snapshot");
		const data = await response.json<{
			projects: Array<{ location: string; origin: string }>;
			milestones: Array<unknown>;
			today: string;
		}>();
		const zone = (name: string): number =>
			data.projects.filter((project) => project.location === name).length;
		expect(data.projects).toHaveLength(20);
		// The original page shows Kulim 9, because it counts AIXTRON (Penang, site not stated) there. The page does the same.
		expect([zone("Kulim"), zone("Batu Kawan"), zone("Bayan Lepas"), zone("Penang")]).toEqual([
			8, 4, 7, 1,
		]);
		expect(data.today).toBe(today);
	});

	it("hides a job that was not seen for more than seven days", async () => {
		for (const [id, seen] of [
			["old", "2026-12-24"],
			["recent", "2026-12-25"],
		] as const) {
			await DB.prepare(
				"INSERT INTO jobs (employer, ext_id, title, url, location, zone, category, first_seen, last_seen) VALUES ('Intel', ?1, ?1, 'x', 'x', 'Kulim', 'x', 'x', ?2)",
			)
				.bind(id, seen)
				.run();
		}
		await publishSnapshot(DB, now);
		const data = await (
			await exports.default.fetch("https://site.test/api/snapshot?jobs")
		).json<{ jobs: Array<{ title: string }> }>();
		expect(data.jobs.map((job) => job.title)).toEqual(["recent"]);
	});

	it("has no public way to start a run", async () => {
		const response = await exports.default.fetch("https://site.test/dev/run", {
			method: "POST",
			body: "{}",
		});
		expect(response.status).toBe(404);
	});
});
