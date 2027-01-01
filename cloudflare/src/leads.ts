import { extensionOf, MAX_RESUME_BYTES, readLead, RESUME_TYPES } from "./lead-rules.ts";

const MAX_LEADS_PER_DAY = 300;
/** The file, plus space for the other fields. */
const MAX_BODY_BYTES = MAX_RESUME_BYTES + 64 * 1024;

/** First bytes of each file type, so a renamed file does not pass. */
const SIGNATURES: Record<string, Array<number>> = {
	pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
	doc: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
	docx: [0x50, 0x4b, 0x03, 0x04],
};

const reply = (status: number, body: { ok: boolean; field?: string; message?: string }): Response =>
	Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const refuse = (status: number, message: string, field?: string): Response =>
	reply(status, field ? { ok: false, field, message } : { ok: false, message });

async function hasRightContent(file: File): Promise<boolean> {
	const signature = SIGNATURES[extensionOf(file.name)] ?? [];
	const start = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
	return signature.length > 0 && signature.every((byte, index) => start[index] === byte);
}

/**
 * Save one survey in private storage. Nothing here returns or logs personal data, and no route reads it back.
 * The owner reads the leads in the Cloudflare dashboard.
 */
export async function saveLead(request: Request, env: Env, now = new Date()): Promise<Response> {
	if (request.headers.get("Origin") !== new URL(request.url).origin) {
		return refuse(403, "Send the survey from the tracker page.");
	}
	const length = Number(request.headers.get("Content-Length") ?? Number.NaN);
	if (!Number.isFinite(length)) {
		return refuse(411, "The survey was not sent correctly. Try again.");
	}
	if (length > MAX_BODY_BYTES) {
		return refuse(413, "The resume must be 5 MB at most.", "resume");
	}
	const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
	if (!(await env.LEAD_LIMIT.limit({ key: visitor })).success) {
		return refuse(429, "Too many tries. Wait one minute, then try again.");
	}

	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return refuse(400, "The survey was not sent correctly. Try again.");
	}
	const result = readLead(form);
	if (!result.ok) {
		return refuse(422, result.message, result.field);
	}
	const { lead } = result;
	if (lead.resume && !(await hasRightContent(lead.resume))) {
		return refuse(422, "This file is not a real PDF, DOC or DOCX file.", "resume");
	}

	const createdAt = now.toISOString();
	const id = crypto.randomUUID();
	const resumeKey = lead.resume ? `${id}.${extensionOf(lead.resume.name)}` : null;
	try {
		const today = await env.DB.prepare("SELECT COUNT(*) AS total FROM leads WHERE created_at >= ?")
			.bind(createdAt.slice(0, 10))
			.first<number>("total");
		if ((today ?? 0) >= MAX_LEADS_PER_DAY) {
			return refuse(503, "The survey is full for today. Try again tomorrow.");
		}
		if (lead.resume && resumeKey) {
			await env.RESUMES.put(resumeKey, lead.resume, {
				httpMetadata: { contentType: RESUME_TYPES[extensionOf(lead.resume.name)] ?? "" },
			});
		}
		await env.DB.prepare(
			`INSERT INTO leads (id, created_at, email, experience, sector, sector_other, linkedin_url, phone, resume_key, resume_name, followed, consent_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
		)
			.bind(
				id,
				createdAt,
				lead.email,
				lead.experience,
				lead.sector,
				lead.sectorOther,
				lead.linkedin,
				lead.phone,
				resumeKey,
				lead.resume?.name.slice(0, 150) ?? null,
				createdAt,
			)
			.run();
	} catch {
		// Log no details: an error text could contain personal data.
		console.error("A lead was not saved");
		if (resumeKey) {
			await env.RESUMES.delete(resumeKey).catch(() =>
				console.error("A resume without a lead remains"),
			);
		}
		return refuse(500, "The survey was not saved. Try again later.");
	}
	return reply(201, { ok: true });
}
