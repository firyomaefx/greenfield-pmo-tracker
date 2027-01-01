// Text rules ported from the first version of the tracker (company_matcher.py, nlp_processor.py, job_scraper.py).

export const ZONES = ["Kulim", "Batu Kawan", "Bayan Lepas"] as const;
export type Zone = (typeof ZONES)[number] | "Penang";

// Project name -> names that appear in news.
// "Pivotal" and "Benchmark" alone are ordinary words, so they need a second word.
const COMPANY_ALIASES: Record<string, Array<string>> = {
	Novolyte: ["Novolyte", "Capchem"],
	AIXTRON: ["AIXTRON"],
	Medtronic: ["Medtronic"],
	Ferrotec: ["Ferrotec"],
	"Ichia Technologies": ["Ichia"],
	"AT&S": ["AT&S", "AT & S"],
	"Hyundai Motor": ["Hyundai"],
	Unigen: ["Unigen"],
	"Pivotal Systems": ["Pivotal Systems"],
	"UMediC Group Berhad": ["UMediC"],
	"Hotayi Electronic": ["Hotayi"],
	"Benchmark Precision Technologies": ["Benchmark Precision", "Benchmark Electronics"],
	"Chipbond Technology": ["Chipbond"],
	AMD: ["AMD", "Advanced Micro Devices"],
	"Monolithic Power Systems (MPS)": ["Monolithic Power"],
	"Bitdeer Technologies": ["Bitdeer"],
	congatec: ["congatec"],
	"V-Chip": ["V-Chip", "VChip"],
	Hanic: ["Hanic"],
	"Penang ATE Campus": ["Penang ATE Campus", "ATE Campus"],
};

const ZONE_PATTERNS: Array<[RegExp, Zone]> = [
	[/\bKulim\b|\bKHTP\b/i, "Kulim"],
	[/\bBatu\s+Kawan\b|\bBKIP\b|\bValdor\b/i, "Batu Kawan"],
	[/\bBayan\s+Lepas\b|\bGBS\s+by\s+the\s+Sea\b/i, "Bayan Lepas"],
];

/** Places in Penang state that are outside the three tracked zones. */
export const OTHER_PENANG_SITES =
	/\b(Perai|Prai|Juru|Bukit Minyak|Bukit Mertajam|Simpang Ampat|Seberang Jaya|Butterworth|Kepala Batas|Nibong Tebal)\b/i;

/** Areas that only jobs use, because projects have the three tracked zones. */
export type JobZone = Zone | "Other Penang" | "Kedah and Perlis" | "Perak";

// The first match wins, so an exact site comes before its state. 09000, 09700 and 11900 are postcodes.
const JOB_ZONE_PATTERNS: Array<[RegExp, JobZone]> = [
	...ZONE_PATTERNS,
	[/\bKarangan\b|\b09000\b|\b09700\b/i, "Kulim"],
	[/\b11900\b/, "Bayan Lepas"],
	[
		/\b(Perai|Prai|Juru|Bukit Minyak|Bukit Mertajam|Simpang Ampat|Seberang (?:Jaya|Perai)|Butterworth|Kepala Batas|Nibong Tebal|George\s?town|Bayan Baru|Gelugor|Jelutong)\b/i,
		"Other Penang",
	],
	[
		/\b(Kedah|Perlis|Sungai Petani|Alor Setar|Gurun|Bukit Kayu Hitam|Langkawi|Kangar|Padang Besar)\b/i,
		"Kedah and Perlis",
	],
	[/\b(Perak|Ipoh|Taiping|Kamunting|Batu Gajah|Parit Buntar)\b/i, "Perak"],
	[/\bPenang\b|\bPulau Pinang\b/i, "Penang"],
];

/** Area from the stated location only. Returns null when the job is outside northern Malaysia. */
export function jobZone(location: string): JobZone | null {
	return JOB_ZONE_PATTERNS.find(([pattern]) => pattern.test(location))?.[1] ?? null;
}

const PROJECT_WORDS =
	/\b(groundbreaking|ground-breaking|breaks? ground|broke ground|new (?:\w+[\s-]){0,3}(?:plant|factory|facility|campus|site|centre|center|refinery|hub|office)|plant|factory|facility|facilities|inaugurat\w+|officially open\w*|grand opening|construction|expansion|expands?|manufacturing|production)\b/i;

/** Position of a name as a whole word, or -1. */
function findWord(name: string, text: string): number {
	const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
	return text.search(new RegExp(String.raw`(?<![\w-])${escaped}(?!\w)`, "i"));
}

/** Company name without its legal form, so "Coherent Corp." and "Coherent" are the same company. */
export function shortName(name: string): string {
	const short = name
		.replaceAll(/\([^)]*\)/g, " ")
		.replaceAll(
			/\b(sdn\.?|bhd\.?|berhad|inc\.?|corp\.?|corporation|co\.?|ltd\.?|limited|plc|gmbh|ag|se|pte\.?|llc|group|holdings?|malaysia|penang|kulim)(?=[\s,.]|$)/gi,
			" ",
		)
		.replaceAll(/[\s,.]+/g, " ")
		.trim();
	return short || name.trim();
}

/** Name of the first tracked project in the text. knownNames adds auto-detected projects. */
export function matchCompany(text: string, knownNames: ReadonlyArray<string> = []): string | null {
	const aliases = new Map(Object.entries(COMPANY_ALIASES));
	for (const name of knownNames) {
		if (!aliases.has(name)) {
			aliases.set(name, [shortName(name)]);
		}
	}
	let best: { at: number; name: string } | null = null;
	for (const [name, options] of aliases) {
		for (const option of options) {
			const at = findWord(option, text);
			if (at >= 0 && (!best || at < best.at)) {
				best = { at, name };
			}
		}
	}
	return best?.name ?? null;
}

/** True if the text names this project, by any of its known names. */
export function namesProject(text: string, project: string): boolean {
	return (COMPANY_ALIASES[project] ?? [shortName(project)]).some(
		(option) => findWord(option, text) >= 0,
	);
}

export function mentions(text: string, name: string): boolean {
	return findWord(shortName(name), text) >= 0 || findWord(name, text) >= 0;
}

/** The sub-zones that the text names. */
export function zonesIn(text: string): Array<Zone> {
	return ZONE_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, zone]) => zone);
}

export function namesPenang(text: string): boolean {
	return /\bPenang\b|\bPulau Pinang\b/i.test(text);
}

/** Cheap check before the AI reads an article. */
export function isCandidate(
	text: string,
	localSource: boolean,
	knownNames: ReadonlyArray<string>,
): boolean {
	const company = matchCompany(text, knownNames) !== null;
	const project = PROJECT_WORDS.test(text);
	if (localSource) {
		return company || project;
	}
	const local = zonesIn(text).length > 0 || namesPenang(text);
	return local && (company || project);
}

export function hasProjectWords(text: string): boolean {
	return PROJECT_WORDS.test(text);
}

// The first match wins, so the seniority words come before the job-type words.
const CATEGORY_RULES: Array<[RegExp, string]> = [
	[/\b(intern|internship|trainee|graduate)\b/i, "Internship"],
	[/\b(manager|director|head of|president|vp)\b/i, "Management"],
	[/\b(supervisor|team lead|team leader|shift lead|line leader|foreman)\b/i, "Supervisor"],
	[/\btechnicians?\b/i, "Technician"],
	[
		/\b(software|developer|programmer|network|system admin|sap|erp|data analyst|data scientist|cyber\w*)\b/i,
		"IT",
	],
	[/\bIT\b/, "IT"],
	[/\b(engineers?|engineering|r&d)\b/i, "Engineer"],
	[
		/\b(logistics|warehouse|forklift|driver|shipping|receiving|inventory|storekeeper|material handler|buyer|planner|supply chain)\b/i,
		"Logistics",
	],
	[
		/\b(admin|hr|human resources?|receptionist|clerk|office|accountant|accounting|finance|financial|payroll)\b/i,
		"Admin",
	],
	[/\b(operators?|assembler|production|packer|general worker|inspector)\b/i, "Operator"],
];

export function jobCategory(title: string): string {
	return CATEGORY_RULES.find(([pattern]) => pattern.test(title))?.[1] ?? "Other";
}

export function slugify(name: string): string {
	return name
		.toLowerCase()
		.replaceAll("&", "-and-")
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "");
}

/** Calendar date in Malaysia (UTC+8), as yyyy-mm-dd. */
export function malaysiaDate(at: Date, offsetDays = 0): string {
	return new Date(at.getTime() + 8 * 3_600_000 + offsetDays * 86_400_000)
		.toISOString()
		.slice(0, 10);
}
