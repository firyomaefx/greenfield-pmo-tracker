import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { publishSnapshot } from "../src/snapshot.ts";

const SITE = "https://site.test";
const PDF = "%PDF-1.7 test";
let visitor = 0;
type Row = Record<string, string | number | null>;

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM leads").run();
	const { objects } = await env.RESUMES.list();
	await env.RESUMES.delete(objects.map((object) => object.key));
});

const valid = {
	email: "person@example.com",
	experience: "Senior",
	sector: "MedTech",
	linkedin: "linkedin.com/in/test-person/?utm_source=x",
	followed: "yes",
	consent: "yes",
};

async function send(
	fields: Record<string, string | File>,
	headers: Record<string, string> = {},
): Promise<Response> {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) {
		form.append(name, value);
	}
	const encoded = new Response(form);
	const type = encoded.headers.get("Content-Type") ?? "";
	const body = await encoded.arrayBuffer();
	return exports.default.fetch(`${SITE}/api/leads`, {
		method: "POST",
		body,
		headers: {
			Origin: SITE,
			"Content-Type": type,
			"Content-Length": String(body.byteLength),
			"CF-Connecting-IP": `192.0.2.${++visitor}`,
			...headers,
		},
	});
}
const saved = async (): Promise<Array<Row>> =>
	(await env.DB.prepare("SELECT * FROM leads").all<Row>()).results;
const files = async (): Promise<number> => (await env.RESUMES.list()).objects.length;
const resume = (name: string, content: string | Uint8Array<ArrayBuffer> = PDF): File =>
	new File([content], name);

describe("survey", () => {
	it("saves a valid survey and returns no data", async () => {
		const response = await send(valid);
		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({ ok: true });
		expect(await saved()).toMatchObject([
			{
				email: "person@example.com",
				experience: "Senior",
				sector: "MedTech",
				sector_other: null,
				linkedin_url: "https://www.linkedin.com/in/test-person",
				phone: null,
				resume_key: null,
				followed: 1,
			},
		]);
	});

	it("saves a resume of 5 MB without a LinkedIn address, under a random name", async () => {
		const big = new Uint8Array(5 * 1024 * 1024);
		big.set(new TextEncoder().encode(PDF));
		const response = await send({ ...valid, linkedin: "", resume: resume("My CV.pdf", big) });
		expect(response.status).toBe(201);
		const [lead] = await saved();
		expect(lead).toMatchObject({ linkedin_url: null, resume_name: "My CV.pdf" });
		expect(String(lead?.["resume_key"])).toMatch(/^[\da-f-]{36}\.pdf$/);
		expect((await env.RESUMES.head(String(lead?.["resume_key"])))?.size).toBe(big.length);
	});

	it.each(["+1 (415) 555-0100", "+65 9123 4567", "012-345 6789"])("accepts %s", async (phone) => {
		expect((await send({ ...valid, phone })).status).toBe(201);
	});

	it("saves the text for another sector", async () => {
		expect((await send({ ...valid, sector: "Other", sectorOther: "Food" })).status).toBe(201);
		expect(await saved()).toMatchObject([{ sector: "Other", sector_other: "Food" }]);
	});

	it.each<[string, string, Record<string, string | File>]>([
		["a bad email", "email", { email: "person@example" }],
		["no experience", "experience", { experience: "" }],
		["an unknown experience", "experience", { experience: "Chief" }],
		["no sector", "sector", { sector: "" }],
		["Other with empty text", "sectorOther", { sector: "Other", sectorOther: "  " }],
		["no LinkedIn and no resume", "linkedin", { linkedin: "" }],
		["another website", "linkedin", { linkedin: "https://linkedin.com.example.org/in/me" }],
		["a LinkedIn page that is no profile", "linkedin", { linkedin: "linkedin.com/company/x" }],
		["no follow tick", "followed", { followed: "" }],
		["no consent", "consent", { consent: "" }],
		["a wrong phone", "phone", { phone: "call me" }],
		["a wrong file type", "resume", { resume: resume("cv.exe") }],
		["a renamed file", "resume", { resume: resume("cv.pdf", "MZ program") }],
		["an empty file", "resume", { resume: resume("cv.pdf", "") }],
		[
			"a file over 5 MB",
			"resume",
			{ resume: resume("cv.pdf", new Uint8Array(5 * 1024 * 1024 + 1)) },
		],
	])("rejects %s and saves nothing", async (_name, field, change) => {
		const response = await send({ ...valid, ...change });
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ ok: false, field });
		expect(await saved()).toEqual([]);
		expect(await files()).toBe(0);
	});

	it("rejects other websites, large bodies and too many tries", async () => {
		expect((await send(valid, { Origin: "https://other.test" })).status).toBe(403);
		const big = resume("cv.pdf", new Uint8Array(6 * 1024 * 1024));
		expect((await send({ ...valid, resume: big })).status).toBe(413);
		expect(await saved()).toEqual([]);
		const statuses = [];
		for (let index = 0; index < 7; index++) {
			statuses.push(
				(await send({ ...valid, email: "bad" }, { "CF-Connecting-IP": "198.51.100.7" })).status,
			);
		}
		expect(statuses.at(-1)).toBe(429);
	});

	it("removes the resume if the lead cannot be saved", async () => {
		await env.DB.prepare(
			"CREATE TRIGGER broken BEFORE INSERT ON leads BEGIN SELECT RAISE(ABORT, 'broken'); END",
		).run();
		expect((await send({ ...valid, resume: resume("cv.pdf") })).status).toBe(500);
		await env.DB.prepare("DROP TRIGGER broken").run();
		expect(await files()).toBe(0);
	});

	it("stops at the daily limit", async () => {
		await env.DB.prepare(
			`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300)
			 INSERT INTO leads SELECT i, ?1, 'x', 'x', 'x', NULL, NULL, NULL, NULL, NULL, 1, ?1 FROM n`,
		)
			.bind(new Date().toISOString())
			.run();
		expect((await send(valid)).status).toBe(503);
	});
});

describe("privacy", () => {
	it.each(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"])(
		"has no %s route for leads",
		async (method) => {
			await send(valid);
			for (const path of ["/api/leads", "/api/leads/", "/leads", "/api/leads.json"]) {
				const response = await exports.default.fetch(`${SITE}${path}`, { method });
				expect(response.status).toBe(404);
				expect(await response.text()).not.toContain("person@example.com");
			}
		},
	);

	it("keeps leads out of the public snapshot", async () => {
		await send({ ...valid, phone: "+60 12 345 6789" });
		await publishSnapshot(env.DB, new Date());
		const text = await (await exports.default.fetch(`${SITE}/api/snapshot?private`)).text();
		expect(text).toContain("Novolyte");
		expect(text).not.toMatch(/person@example\.com|test-person|345 6789|leads/);
	});
});
