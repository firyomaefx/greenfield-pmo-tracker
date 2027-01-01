import { describe, expect, it } from "vite-plus/test";
import { verify } from "../src/extract.ts";
import type { Extraction } from "../src/extract.ts";
import {
	isCandidate,
	jobCategory,
	malaysiaDate,
	matchCompany,
	shortName,
	slugify,
	zonesIn,
} from "../src/match.ts";
import { EMPLOYERS, jobZone, postedDate, toJob } from "../src/sources/jobs.ts";
import { articleText, parseFeed } from "../src/sources/news.ts";

describe("company and zone matching", () => {
	it.each([
		["AT&S starts mass production in Kulim", "AT&S"],
		["Hotayi and AMD sign a deal", "Hotayi Electronic"],
		["Benchmark interest rates stay flat", null],
		["A pivotal year for Penang", null],
		["Amdocs hires in Penang", null],
		["Ferrotec's second Kulim plant opens", "Ferrotec"],
	])("%s", (text, name) => expect(matchCompany(text)).toBe(name));

	it("finds auto-detected projects without their legal form", () => {
		expect(matchCompany("Coherent Corp. hires 200 people", ["Coherent"])).toBe("Coherent");
		expect(shortName("TANAKA MEP Refinery Sdn. Bhd.")).toBe("TANAKA MEP Refinery");
		expect(shortName("Eppendorf SE")).toBe("Eppendorf");
	});

	it("reads zones", () => {
		expect(zonesIn("a plant at KHTP and one at BKIP")).toEqual(["Kulim", "Batu Kawan"]);
		expect(zonesIn("somewhere in Penang")).toEqual([]);
	});

	it("keeps only local project news", () => {
		expect(isCandidate("AMD shares rise in New York", false, [])).toBe(false);
		expect(isCandidate("New factory opens in Johor", false, [])).toBe(false);
		expect(isCandidate("Acme opens new factory in Batu Kawan", false, [])).toBe(true);
	});

	it("makes stable links and Malaysia dates", () => {
		expect(slugify("AT&S")).toBe("at-and-s");
		expect(slugify("Monolithic Power Systems (MPS)")).toBe("monolithic-power-systems-mps");
		expect(malaysiaDate(new Date("2026-12-31T22:00:00Z"))).toBe("2027-01-01");
	});
});

describe("news feed", () => {
	const xml = `<rss><channel><title>x</title><item><title>A &#8211; B &amp; C</title><link>https://a.test/1</link><pubDate>Thu, 31 Dec 2026 20:00:00 +0000</pubDate>
<content:encoded><![CDATA[<p>${"Acme builds a plant. ".repeat(12)}</p><script>bad()</script><p>About InvestPenang</p><p>Batu Kawan</p>]]></content:encoded></item>
<item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`;

	it("reads items and ignores unsafe links", () => {
		const items = parseFeed(xml);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			title: "A – B & C",
			url: "https://a.test/1",
			publishedOn: "2027-01-01",
		});
	});

	it("removes scripts and the standard ending", () => {
		const text = articleText(parseFeed(xml)[0]?.html ?? "");
		expect(text).toContain("Acme builds a plant.");
		expect(text).not.toMatch(/bad|Batu Kawan/);
	});
});

describe("jobs", () => {
	const now = new Date("2027-01-01T04:00:00Z");
	const [medtronic] = EMPLOYERS;

	it("reads dates and does not invent one for 30+ days", () => {
		expect(postedDate("Posted Today", now)).toBe("2027-01-01");
		expect(postedDate("Posted Yesterday", now)).toBe("2026-12-31");
		expect(postedDate("Posted 7 Days Ago", now)).toBe("2026-12-25");
		expect(postedDate("Posted 30+ Days Ago", now)).toBeNull();
	});

	it("uses the stated place and never guesses a zone", () => {
		expect(jobZone("Kulim, Kedah, Malaysia")).toBe("Kulim");
		expect(jobZone("Malaysia, Penang")).toBe("Penang");
		expect(jobZone("Singapore")).toBeNull();
		expect(jobZone("Penang, Malaysia - Juru")).toBeNull();
		if (!medtronic) {
			throw new Error("no employer");
		}
		expect(
			toJob(
				{
					title: "Buyer",
					externalPath: "/job/Kulim-Kedah-Malaysia/Buyer_R1",
					locationsText: "2 Locations",
					bulletFields: ["R1"],
				},
				medtronic,
				now,
			),
		).toMatchObject({
			zone: "Kulim",
			extId: "R1",
			url: "https://medtronic.wd1.myworkdayjobs.com/MedtronicCareers/job/Kulim-Kedah-Malaysia/Buyer_R1",
		});
		expect(
			toJob(
				{ title: "Buyer", externalPath: "/job/Texas/Buyer_R2", locationsText: "Texas" },
				medtronic,
				now,
			),
		).toBeNull();
	});

	it.each([
		["Engineering Manager", "Management"],
		["Production Supervisor", "Supervisor"],
		["Process Engineer", "Engineer"],
		["IT Analyst", "IT"],
		["Make it work", "Other"],
		["Engineering Intern", "Internship"],
	])("%s is %s", (title, category) => expect(jobCategory(title)).toBe(category));
});

describe("checks on the AI", () => {
	const title = "Acme breaks ground in Batu Kawan";
	const body =
		"Acme Sdn. Bhd. broke ground on its new RM70 million plant in Batu Kawan, Penang. The site will create 1,200 jobs. Acme is 30 years old.";
	const good: Extraction = {
		kind: "new_project",
		company: "Acme Sdn. Bhd.",
		zone: "Batu Kawan",
		sector: "Metals",
		status: "Under Construction",
		headline: "Acme breaks ground on RM70 million plant",
		summary: "Acme started work on a plant with 1,200 jobs.",
		investment: "RM70 million",
		jobs: 1200,
		evidence: "Acme Sdn. Bhd. broke ground on its new RM70 million plant in Batu Kawan, Penang.",
	};
	const reason = (change: Partial<Extraction>): string => {
		const verdict = verify({ ...good, ...change }, title, body, []);
		return verdict.ok ? "ok" : verdict.reason;
	};

	it("accepts a supported answer", () => {
		expect(verify(good, title, body, [])).toMatchObject({
			ok: true,
			isNew: true,
			project: "Acme",
			zone: "Batu Kawan",
		});
	});
	it("adds to a known project instead of making a second one", () => {
		expect(verify(good, title, body, ["Acme"])).toMatchObject({
			ok: true,
			isNew: false,
			project: "Acme",
		});
	});
	it("rejects invented facts", () => {
		expect(
			reason({ evidence: "Acme will invest in a large new factory in Batu Kawan soon." }),
		).toMatch(/evidence/);
		expect(reason({ company: "Globex" })).toMatch(/company/);
		expect(reason({ zone: "Kulim" })).toMatch(/zone/);
		expect(reason({ investment: "RM700 million" })).toMatch(/number 700/);
		expect(reason({ summary: "It opens in 2031." })).toMatch(/number 2031/);
		expect(reason({ kind: "none" })).toMatch(/not about/);
		expect(reason({ zone: "Other" })).toMatch(/outside/);
		expect(reason({ kind: "progress" })).toMatch(/not tracked/);
	});
	it("drops a number that is not a job count", () => {
		const verdict = verify({ ...good, jobs: 30 }, title, body, []);
		expect(verdict.ok && verdict.item.jobs).toBeNull();
		expect(verify(good, title, body, [])).toMatchObject({ item: { jobs: 1200 } });
	});
	it("rejects a new site in another part of Penang", () => {
		const text = "Acme opens a new factory in Perai, Penang, its first in Malaysia.";
		expect(
			verify(
				{
					...good,
					zone: "Penang",
					headline: "Acme opens factory",
					summary: "Acme opened a factory.",
					investment: null,
					jobs: null,
					evidence: text,
				},
				"Acme",
				text,
				[],
			),
		).toMatchObject({ ok: false, reason: "outside the tracked zones" });
	});
});
