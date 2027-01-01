import { malaysiaDate } from "../match.ts";

export type NewsSource = {
	name: string;
	feed: string;
	/** The source reports only on Penang or on one tracked company, so a zone name is not required. */
	local: boolean;
	/** WordPress feeds serve older pages with ?paged=N. */
	pages: boolean;
};

export const NEWS_SOURCES: Array<NewsSource> = [
	{ name: "InvestPenang", feed: "https://investpenang.gov.my/feed/", local: true, pages: true },
	{ name: "MIDA", feed: "https://www.mida.gov.my/feed/", local: false, pages: true },
	{
		name: "Free Malaysia Today",
		feed: "https://www.freemalaysiatoday.com/category/business/feed/",
		local: false,
		pages: false,
	},
	{ name: "UMediC", feed: "https://www.umedic.com.my/feed/", local: true, pages: false },
];

export type Article = { url: string; title: string; publishedOn: string | null; html: string };

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	hellip: "…",
	ndash: "–",
	mdash: "—",
	rsquo: "’",
	lsquo: "‘",
	rdquo: "”",
	ldquo: "“",
};

function decode(text: string): string {
	return text.replaceAll(
		/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi,
		(whole, dec?: string, hex?: string, name?: string) => {
			if (dec) {
				return String.fromCodePoint(Number(dec));
			}
			if (hex) {
				return String.fromCodePoint(Number.parseInt(hex, 16));
			}
			return ENTITIES[(name ?? "").toLowerCase()] ?? whole;
		},
	);
}

/** Plain text of an HTML fragment. */
export function htmlToText(html: string): string {
	const text = html
		.replaceAll(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
		.replaceAll(/<\/(p|div|li|h\d|tr)>|<br\s*\/?>/gi, "\n")
		.replaceAll(/<[^>]+>/g, " ");
	return decode(text)
		.replaceAll(/[ \t\u00A0]+/g, " ")
		.replaceAll(/\s*\n\s*/g, "\n")
		.trim();
}

function tag(item: string, name: string): string {
	const open = item.indexOf(`<${name}>`);
	if (open < 0) {
		return "";
	}
	const start = open + name.length + 2;
	const value = item.slice(start, item.indexOf(`</${name}>`, start)).trim();
	return value.startsWith("<![CDATA[") ? value.slice(9, value.lastIndexOf("]]>")) : value;
}

/** Article text without the "About InvestPenang" ending, which names other projects and places. */
export function articleText(html: string): string {
	const text = htmlToText(html);
	const end = text.search(/\n\W*About (?:InvestPenang|Invest-in-Penang)/i);
	return (end > 200 ? text.slice(0, end) : text).slice(0, 8000);
}

/** Read RSS items. The body stays as HTML, so known articles cost almost no CPU time. */
export function parseFeed(xml: string): Array<Article> {
	const articles: Array<Article> = [];
	let at = xml.indexOf("<item>");
	while (at >= 0) {
		const end = xml.indexOf("</item>", at);
		if (end < 0) {
			break;
		}
		const item = xml.slice(at, end);
		const url = decode(tag(item, "link"));
		const date = new Date(tag(item, "pubDate"));
		if (url.startsWith("https://") || url.startsWith("http://")) {
			articles.push({
				url,
				title: htmlToText(decode(tag(item, "title"))),
				publishedOn: Number.isNaN(date.getTime()) ? null : malaysiaDate(date),
				html: tag(item, "content:encoded") || decode(tag(item, "description")),
			});
		}
		at = xml.indexOf("<item>", end);
	}
	return articles;
}

export async function fetchText(url: string): Promise<string> {
	const response = await fetch(url, {
		headers: {
			"User-Agent": "GreenfieldTracker/2.0 (daily reader)",
			Accept: "application/rss+xml, application/xml",
		},
		signal: AbortSignal.timeout(25_000),
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	return response.text();
}
