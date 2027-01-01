import { NonRetryableError } from "cloudflare:workflows";
import { jobCategory, jobZone, malaysiaDate } from "../match.ts";
import { htmlToText } from "./news.ts";

/** The software behind a career site. Sites with the same software share their limits. */
export type System = "workday" | "successfactors" | "smartrecruiters";
export type Employer = {
	name: string;
	system: System;
	host: string;
	tenant: string;
	site: string;
	/** Places to search. In SuccessFactors, a quoted place finds the adverts whose text names it, so put it first. */
	terms: Array<string>;
	project?: string;
};

const workday = (
	name: string,
	tenant: string,
	shard: string,
	site: string,
	terms: Array<string>,
	project?: string,
): Employer => ({
	name,
	system: "workday",
	tenant,
	site,
	terms,
	host: `https://${tenant}.${shard}.myworkdayjobs.com`,
	...(project ? { project } : {}),
});

const successFactors = (name: string, host: string, terms: Array<string>): Employer => ({
	name,
	system: "successfactors",
	tenant: "",
	site: "",
	terms,
	host: `https://${host}`,
});

const smartRecruiters = (name: string, site: string, terms: Array<string>): Employer => ({
	name,
	system: "smartrecruiters",
	tenant: "",
	site,
	terms,
	host: "https://careers.smartrecruiters.com",
});

// Public career sites that answer a plain search for a northern place. Checked on 2027-01-01.
// Read only pages that the site's robots.txt allows: not /services/ (SuccessFactors), not api.smartrecruiters.com,
// and not the Bosch site.
export const EMPLOYERS: Array<Employer> = [
	workday("Medtronic", "medtronic", "wd1", "MedtronicCareers", ["Kulim"], "Medtronic"),
	workday("Intel", "intel", "wd1", "External", ["Kulim", "Penang"]),
	workday("Micron", "micron", "wd1", "External", ["Penang"]),
	workday("Jabil", "jabil", "wd5", "Jabil_Careers", ["Penang", "Kulim"]),
	workday("Dexcom", "dexcom", "wd1", "Dexcom", ["Penang"]),
	workday("Flex", "flextronics", "wd1", "Careers", ["Penang"]),
	workday("GlobalFoundries", "globalfoundries", "wd1", "External", ["Penang"]),
	workday("Applied Materials", "amat", "wd1", "External", ["Kulim", "Penang"]),
	workday("Agilent", "agilent", "wd5", "Agilent_Careers", ["Penang"]),
	workday("Broadcom", "broadcom", "wd1", "External_Career", ["Penang"]),
	workday("Analog Devices", "analogdevices", "wd1", "External", ["Penang"]),
	workday("Smith+Nephew", "smithnephew", "wd5", "External", ["Penang"]),
	successFactors("Celestica", "careers.celestica.com", ["Kulim", '"Bayan Lepas"', "Penang"]),
	successFactors("Boston Scientific", "jobs.bostonscientific.com", ['"Batu Kawan"', "Penang"]),
	successFactors("AMETEK", "jobs.ametek.com", ["Penang"]),
	successFactors("Teradyne", "jobs.teradyne.com", ["Penang"]),
	smartRecruiters("Western Digital", "WesternDigital", ["Bayan Lepas"]),
	smartRecruiters("Avery Dennison", "AveryDennison", ["Kulim"]),
	smartRecruiters("Eurofins", "Eurofins", ["Penang"]),
	smartRecruiters("SGS", "SGS", ["Perai", "Prai"]),
	smartRecruiters("JDE Peet's", "JacobsDouweEgberts", ["Ipoh"]),
];

/** Start of the error text when a career site refuses automated reading. */
export const REFUSED = "Automated reading refused";

export const PAGE_SIZE = 20;
const MAX_PAGES = 15;

export type Job = {
	extId: string;
	title: string;
	url: string;
	location: string;
	zone: string;
	category: string;
	postedOn: string | null;
};
type Posting = {
	title?: string;
	externalPath?: string;
	locationsText?: string;
	postedOn?: string;
	bulletFields?: Array<string>;
};

/** "Posted 7 Days Ago" -> date. "30+ Days Ago" has no exact date, so it gives null. */
export function postedDate(text: string | undefined, now: Date): string | null {
	if (!text) {
		return null;
	}
	if (/today/i.test(text)) {
		return malaysiaDate(now);
	}
	if (/yesterday/i.test(text)) {
		return malaysiaDate(now, -1);
	}
	const days = /(\d+)(\+?)\s+days?\s+ago/i.exec(text);
	return days && !days[2] ? malaysiaDate(now, -Number(days[1])) : null;
}

export function toJob(posting: Posting, employer: Employer, now: Date): Job | null {
	const path = posting.externalPath;
	if (!posting.title || !path?.startsWith("/job/")) {
		return null;
	}
	// "2 Locations" does not say where, but the path starts with the main location.
	const pathPlace = (path.split("/")[2] ?? "").replaceAll("-", " ");
	const stated = posting.locationsText ?? "";
	const location = jobZone(stated) ? stated : pathPlace;
	const zone = jobZone(location);
	if (!zone) {
		return null;
	}
	return {
		extId: posting.bulletFields?.[0] ?? path,
		title: posting.title.replaceAll(/\s+/g, " ").trim(),
		url: `${employer.host}/${employer.site}${path}`,
		location,
		zone,
		category: jobCategory(posting.title),
		postedOn: postedDate(posting.postedOn, now),
	};
}

const USER_AGENT = "GreenfieldTracker/2.0 (daily reader)";

/** One page of results, and the cursors of the pages that follow it. */
export type JobPage = { jobs: Array<Job>; next: Array<string> };

function check(response: Response): void {
	// A bot check or a limit means "no". The run then leaves all sites of this system alone for the day.
	if (response.status === 403 || response.status === 429) {
		throw new NonRetryableError(`${REFUSED} (HTTP ${response.status})`);
	}
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
}

async function fetchPage(url: string): Promise<string> {
	const response = await fetch(url, {
		headers: { Accept: "text/html", "User-Agent": USER_AGENT },
		signal: AbortSignal.timeout(25_000),
	});
	check(response);
	return response.text();
}

async function fetchWorkday(
	employer: Employer,
	term: string,
	cursor: string,
	now: Date,
): Promise<JobPage> {
	const page = Number(cursor || 0);
	const response = await fetch(
		`${employer.host}/wday/cxs/${employer.tenant}/${employer.site}/jobs`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				"User-Agent": USER_AGENT,
			},
			body: JSON.stringify({
				appliedFacets: {},
				limit: PAGE_SIZE,
				offset: page * PAGE_SIZE,
				searchText: term,
			}),
			signal: AbortSignal.timeout(25_000),
		},
	);
	check(response);
	const data = await response.json<{ jobPostings?: Array<Posting> }>();
	// A changed format must count as a failure, or every job would look closed.
	if (!Array.isArray(data.jobPostings)) {
		throw new Error("Unexpected answer format");
	}
	return {
		jobs: data.jobPostings
			.map((posting) => toJob(posting, employer, now))
			.filter((job) => job !== null),
		next: data.jobPostings.length === PAGE_SIZE && page + 1 < MAX_PAGES ? [String(page + 1)] : [],
	};
}

/** "Dec 30, 2026" -> "2026-12-30". Other forms give null. */
function longDate(text: string): string | null {
	const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(text);
	const month = "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(match?.[1] ?? "?") / 3;
	return match?.[2] && match[3] && Number.isInteger(month) && month >= 0
		? `${match[3]}-${String(month + 1).padStart(2, "0")}-${match[2].padStart(2, "0")}`
		: null;
}

/** Rows of a SuccessFactors result page. `named` is the place that the text of every found advert names. */
export function parseSuccessFactors(
	html: string,
	employer: Employer,
	named: string | null,
): { jobs: Array<Job>; total: number } {
	// Without a match, the page shows recent jobs instead. Those are not results.
	if (/no open positions matching/i.test(html)) {
		return { jobs: [], total: 0 };
	}
	const rows = html.split(/<tr class="data-row/).slice(1);
	if (rows.length === 0) {
		throw new Error("Unexpected answer format");
	}
	const jobs: Array<Job> = [];
	for (const row of rows) {
		const [, path, id, name] =
			/<a\b[^>]*href="(\/(?:[\w-]+\/)?job\/[^"]*\/(\d+)\/)"[^>]*>([^<]+)</.exec(row) ?? [];
		const stated = htmlToText(
			/class="jobLocation">\s*(?:<span[^>]*>)?\s*([^<]+)/.exec(row)?.[1] ?? "",
		);
		const location = named ? `${stated} (advert names ${named})` : stated;
		const zone = jobZone(location);
		if (!path || !id || !name || !jobZone(stated) || !zone) {
			continue;
		}
		const title = htmlToText(name);
		jobs.push({
			extId: id,
			title,
			url: employer.host + path,
			location,
			zone,
			category: jobCategory(title),
			postedOn: longDate(/class="jobDate[^>]*>\s*([^<]+?)\s*</.exec(row)?.[1] ?? ""),
		});
	}
	return { jobs, total: Number(/of <b>(\d+)<\/b>/.exec(html)?.[1] ?? rows.length) };
}

const SF_PAGE_SIZE = 25;
async function fetchSuccessFactors(
	employer: Employer,
	term: string,
	cursor: string,
): Promise<JobPage> {
	const page = Number(cursor || 0);
	const named = /^"(.+)"$/.exec(term)?.[1] ?? null;
	const query = new URLSearchParams({
		q: named ? term : "",
		locationsearch: named ? "Penang" : term,
		startrow: String(page * SF_PAGE_SIZE),
	});
	const { jobs, total } = parseSuccessFactors(
		await fetchPage(`${employer.host}/search/?${query}`),
		employer,
		named,
	);
	return {
		jobs,
		next: (page + 1) * SF_PAGE_SIZE < total && page + 1 < MAX_PAGES ? [String(page + 1)] : [],
	};
}

/** Jobs on a SmartRecruiters page. The place is in the job itself, or in the heading of its group. */
export function parseSmartRecruiters(html: string, groupPlace = ""): Array<Job> {
	const jobs: Array<Job> = [];
	for (const group of html.split(/<section data-qty/)) {
		const heading = htmlToText(/opening-title[^>]*>([^<]*)</.exec(group)?.[1] ?? groupPlace);
		for (const item of group.split(/<li class="opening-job /).slice(1)) {
			const [, url, id] =
				/href="(https:\/\/jobs\.smartrecruiters\.com\/[^"/]+\/(\d+)[^"]*)"/.exec(item) ?? [];
			const title = htmlToText(/job-title[^>]*>([^<]*)</.exec(item)?.[1] ?? "");
			const stated = htmlToText(/class="spl-me-1">([^<]*)</.exec(item)?.[1] ?? "");
			const location = jobZone(stated) ? stated : heading;
			const zone = jobZone(location);
			if (url && id && title && zone) {
				jobs.push({
					extId: id,
					title,
					url,
					location,
					zone,
					category: jobCategory(title),
					postedOn: null,
				});
			}
		}
	}
	return jobs;
}

/** The cursor is the address of a "show more" link. Each link has its own pages, from 0. */
async function fetchSmartRecruiters(
	employer: Employer,
	term: string,
	cursor: string,
): Promise<JobPage> {
	const html = await fetchPage(
		employer.host + (cursor || `/${employer.site}?search=${encodeURIComponent(term)}`),
	);
	// A "show more" page has no headings, but its link names the place of the group.
	const place = new URL(cursor || "/", employer.host).searchParams.get("location") ?? "";
	const jobs = parseSmartRecruiters(html, place);
	if (cursor) {
		const page = Number(/[?&]page=(\d+)/.exec(cursor)?.[1] ?? MAX_PAGES);
		const more = html.includes("opening-job ") && page + 1 < MAX_PAGES;
		return { jobs, next: more ? [cursor.replace(/([?&]page=)\d+/, `$1${page + 1}`)] : [] };
	}
	if (!html.includes("js-openings")) {
		throw new Error("Unexpected answer format");
	}
	const links = [...html.matchAll(/data-more="([^"]*\/api\/more)" href="(\?[^"]+)"/g)]
		.map(([, path, query]) => `${path}${query?.replaceAll("&amp;", "&")}`)
		.filter((link) => link.startsWith(`/${employer.site}/api/more?`));
	return { jobs, next: links.slice(0, MAX_PAGES) };
}

/** One page of search results. An empty cursor is the first page. */
export function fetchJobs(
	employer: Employer,
	term: string,
	cursor: string,
	now: Date,
): Promise<JobPage> {
	switch (employer.system) {
		case "workday":
			return fetchWorkday(employer, term, cursor, now);
		case "successfactors":
			return fetchSuccessFactors(employer, term, cursor);
		case "smartrecruiters":
			return fetchSmartRecruiters(employer, term, cursor);
	}
}
