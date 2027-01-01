import { NonRetryableError } from "cloudflare:workflows";
import { jobCategory, malaysiaDate, namesPenang, OTHER_PENANG_SITES, zonesIn } from "../match.ts";

export type Employer = {
	name: string;
	host: string;
	tenant: string;
	site: string;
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
	tenant,
	site,
	terms,
	host: `https://${tenant}.${shard}.myworkdayjobs.com`,
	...(project ? { project } : {}),
});

// Public career sites that answer a plain search for Penang or Kulim. Checked on 2027-01-01.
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

/** Zone from the stated location only. Returns null when the job is somewhere else. */
export function jobZone(location: string): string | null {
	const zone = zonesIn(location)[0];
	if (zone) {
		return zone;
	}
	return namesPenang(location) && !OTHER_PENANG_SITES.test(location) ? "Penang" : null;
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

/** One page of search results. */
export async function fetchJobs(
	employer: Employer,
	term: string,
	page: number,
	now: Date,
): Promise<{ jobs: Array<Job>; more: boolean; read: number }> {
	const response = await fetch(
		`${employer.host}/wday/cxs/${employer.tenant}/${employer.site}/jobs`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				"User-Agent": "GreenfieldTracker/2.0 (daily reader)",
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
	// A bot check or a limit means "no". The run then stops reading jobs for the day and does not try again.
	if (response.status === 403 || response.status === 429) {
		throw new NonRetryableError(`${REFUSED} (HTTP ${response.status})`);
	}
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	const data = await response.json<{ jobPostings?: Array<Posting> }>();
	// A changed format must count as a failure, or every job would look closed.
	if (!Array.isArray(data.jobPostings)) {
		throw new Error("Unexpected answer format");
	}
	const jobs = data.jobPostings
		.map((posting) => toJob(posting, employer, now))
		.filter((job) => job !== null);
	return {
		jobs,
		read: data.jobPostings.length,
		more: data.jobPostings.length === PAGE_SIZE && page + 1 < MAX_PAGES,
	};
}
