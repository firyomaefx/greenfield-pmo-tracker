/** Rules for the Premium survey. The page and the server both use them. This file holds no data. */

export const EXPERIENCE = ["Junior", "Senior", "Manager", "Leader / Director"];
export const SECTORS = ["Semiconductor", "MedTech", "Other"];
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const RESUME_TYPES: Record<string, string> = {
	pdf: "application/pdf",
	doc: "application/msword",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export type Lead = {
	email: string;
	experience: string;
	sector: string;
	sectorOther: string | null;
	linkedin: string | null;
	phone: string | null;
	resume: File | null;
};
export type LeadResult = { ok: true; lead: Lead } | { ok: false; field: string; message: string };

export const extensionOf = (name: string): string => name.toLowerCase().split(".").at(-1) ?? "";

/** The clean profile address, or null if the text is not a LinkedIn profile. */
export function linkedinProfile(text: string): string | null {
	let url: URL;
	try {
		url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
	} catch {
		return null;
	}
	const profile = /^\/in\/([^/]{2,150})\/?/.exec(url.pathname)?.[1];
	const isLinkedin = url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com");
	return isLinkedin && profile ? `https://www.linkedin.com/in/${profile}` : null;
}

/** Read and check the survey. The first problem decides the message. */
export function readLead(form: FormData): LeadResult {
	const text = (name: string): string => {
		const value = form.get(name);
		return typeof value === "string" ? value.trim() : "";
	};
	const no = (field: string, message: string): LeadResult => ({ ok: false, field, message });

	const email = text("email");
	if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>".]{2,}$/.test(email)) {
		return no("email", "Enter a valid email address.");
	}
	const experience = text("experience");
	if (!EXPERIENCE.includes(experience)) {
		return no("experience", "Select your experience.");
	}
	const sector = text("sector");
	if (!SECTORS.includes(sector)) {
		return no("sector", "Select your sector.");
	}
	const sectorOther = text("sectorOther");
	if (sector === "Other" && (sectorOther === "" || sectorOther.length > 80)) {
		return no("sectorOther", "Write your sector, 80 characters at most.");
	}

	const typed = text("linkedin");
	const linkedin = typed ? linkedinProfile(typed) : null;
	if (typed && !linkedin) {
		return no("linkedin", "Enter a LinkedIn profile address, such as linkedin.com/in/your-name.");
	}
	const file = form.get("resume");
	// A browser sends an empty file if the person chose none.
	const resume =
		file !== null && typeof file !== "string" && (file.size > 0 || file.name) ? file : null;
	if (resume && !Object.hasOwn(RESUME_TYPES, extensionOf(resume.name))) {
		return no("resume", "The resume must be a PDF, DOC or DOCX file.");
	}
	if (resume && (resume.size === 0 || resume.size > MAX_RESUME_BYTES)) {
		return no("resume", "The resume must have content and be 5 MB at most.");
	}
	if (!linkedin && !resume) {
		return no("linkedin", "Add your LinkedIn profile address or a resume.");
	}

	const phone = text("phone");
	// Numbers of all countries are welcome.
	if (phone && !/^(?=.*\d{2})[+()\d\s./-]{5,30}$/.test(phone)) {
		return no("phone", "Check the mobile number, or leave it empty.");
	}
	if (text("followed") !== "yes") {
		return no("followed", "Open the LinkedIn profile, follow, then tick the box.");
	}
	if (text("consent") !== "yes") {
		return no("consent", "Tick the box to receive the updates by email.");
	}
	return {
		ok: true,
		lead: {
			email,
			experience,
			sector,
			sectorOther: sector === "Other" ? sectorOther : null,
			linkedin,
			phone: phone || null,
			resume,
		},
	};
}
