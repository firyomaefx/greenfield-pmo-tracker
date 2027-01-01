import { isPremium, setupUnlock } from "./unlock.ts";

type Project = {
	id: number;
	slug: string;
	name: string;
	location: string;
	verified: number;
	sector: string;
	status: string;
	phase: string;
	investment: string | null;
	jobs: number | null;
	news: string | null;
	origin: "core" | "auto";
	detectedOn: string | null;
};
type Milestone = {
	projectId: number;
	name: string;
	target: string;
	actual: string;
	status: string;
};
type Update = {
	projectId: number;
	origin: "core" | "auto";
	headline: string;
	summary: string | null;
	investment: string | null;
	jobs: number | null;
	source: string | null;
	url: string;
	date: string | null;
	detectedOn: string | null;
};
type Job = {
	employer: string;
	title: string;
	url: string;
	zone: string;
	category: string;
	postedOn: string | null;
	firstSeen: string;
};
type Snapshot = {
	createdAt: string;
	today: string;
	updatedAt: string | null;
	projects: Array<Project>;
	milestones: Array<Milestone>;
	updates: Array<Update>;
	jobs: Array<Job>;
	sources: Array<{ name: string; kind: string; lastOk: string | null; failed: number }>;
};

const ZONES = ["Kulim", "Batu Kawan", "Bayan Lepas", "Penang"];
/** Jobs cover all of northern Malaysia. The areas after the third appear only when they have jobs. */
const JOB_ZONES = [...ZONES.slice(0, 3), "Other Penang", "Kedah and Perlis", "Perak", "Penang"];
const ZONE_LABEL: Record<string, string> = { Penang: "Penang, site not stated" };
const zoneLabel = (zone: string): string => ZONE_LABEL[zone] ?? zone;
const JOBS_PER_PAGE = 8;
/** Other northern places for the Google jobs search. */
const MORE_PLACES = [
	"Karangan",
	"Perai",
	"Sungai Petani",
	"Alor Setar",
	"Perlis",
	"Taiping",
	"Ipoh",
];
/** The Free view shows this many items in each list on the home page. */
const FREE_ITEMS = 3;
/**
 * Employers with a confirmed site in a zone. Sources: MIDA and InvestPenang news pages, checked on 1 January 2027.
 * Their adverts state only "Penang", and some employers have more sites, so the page never gives these jobs a zone.
 */
const EMPLOYERS_WITH_SITE: Record<string, Array<string>> = {
	"Batu Kawan": ["Micron", "Dexcom", "Boston Scientific"],
	"Bayan Lepas": ["Intel", "GlobalFoundries"],
};
/** The original tracker counts AIXTRON in its Kulim group, although its exact Penang site is not confirmed. */
const groupOf = (project: Project): string =>
	project.origin === "core" && project.location === "Penang" ? "Kulim" : project.location;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
	const element = document.getElementById(id);
	if (!element) {
		throw new Error(`Missing #${id}`);
	}
	return element as T;
};

type Child = Node | string | null | undefined | false;
/** Create an element. Text always goes in as text, so data from outside can never become HTML. */
function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	attributes: Record<string, string | boolean | (() => void)> = {},
	...children: Array<Child>
): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	for (const [name, value] of Object.entries(attributes)) {
		if (typeof value === "function") {
			element.addEventListener(name, value);
		} else if (value === true) {
			element.setAttribute(name, "");
		} else if (value !== false) {
			element.setAttribute(name, value);
		}
	}
	for (const child of children) {
		if (child) {
			element.append(child);
		}
	}
	return element;
}

const link = (url: string, text: string, className = ""): HTMLElement =>
	/^https?:\/\//.test(url)
		? h(
				"a",
				{ href: url, target: "_blank", rel: "noopener", class: className },
				text,
				h("span", { class: "sr" }, " (opens in a new tab)"),
			)
		: h("span", {}, text);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function showDate(date: string | null): string {
	const [year, month, day] = (date ?? "").split("-");
	return year && month
		? [day && Number(day), MONTHS[Number(month) - 1], year].filter(Boolean).join(" ")
		: "";
}

let data: Snapshot;
const daysAgo = (date: string): number =>
	Math.round((Date.parse(data.today) - Date.parse(date)) / 86_400_000);
const isNew = (job: Job): boolean => job.postedOn !== null && daysAgo(job.postedOn) <= 7;
function age(job: Job): string {
	if (!job.postedOn) {
		// Workday gives no exact date after 30 days. Some other sites list no date.
		return job.url.includes(".myworkdayjobs.com/")
			? "Posted more than 30 days ago"
			: "Date not listed";
	}
	const days = daysAgo(job.postedOn);
	return days <= 0
		? "Posted today"
		: days === 1
			? "Posted yesterday"
			: days <= 30
				? `Posted ${days} days ago`
				: `Posted ${showDate(job.postedOn)}`;
}
const googleJobs = (query: string): string =>
	`https://www.google.com/search?q=${encodeURIComponent(query)}&udm=8`;

const zoneTag = (zone: string): HTMLElement =>
	h("span", { class: "tag zone", "data-zone": zone }, zoneLabel(zone));
const autoTag = (): HTMLElement => h("span", { class: "tag auto" }, "Auto-detected");

/** A row of buttons that act as one choice. */
function chips(
	host: HTMLElement,
	options: Array<{ value: string; label: string; count: number }>,
	current: string,
	choose: (value: string) => void,
): void {
	host.replaceChildren(
		...options.map(({ value, label, count }) =>
			h(
				"button",
				{
					type: "button",
					class: "chip",
					"aria-pressed": String(value === current),
					"data-zone": value,
					click: () => {
						choose(value);
						host.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
					},
				},
				label,
				h("span", { class: "count" }, String(count)),
			),
		),
	);
}

function fillSelect(id: string, values: Array<string>): HTMLSelectElement {
	const select = $<HTMLSelectElement>(id);
	for (const value of [...new Set(values)].toSorted((a, b) => a.localeCompare(b))) {
		select.append(h("option", { value }, value));
	}
	return select;
}

// ---------- Jobs ----------
const jobState = { zone: "", shown: JOBS_PER_PAGE };

function filteredJobs(ignoreZone = false): Array<Job> {
	const text = $<HTMLInputElement>("job-search").value.trim().toLowerCase();
	const type = $<HTMLSelectElement>("job-type").value;
	const employer = $<HTMLSelectElement>("job-employer").value;
	return data.jobs.filter(
		(job) =>
			(ignoreZone || !jobState.zone || job.zone === jobState.zone) &&
			(!type || job.category === type) &&
			(!employer || job.employer === employer) &&
			(!text || `${job.title} ${job.employer}`.toLowerCase().includes(text)),
	);
}

function renderJobs(): void {
	const inAllZones = filteredJobs(true);
	const jobs = filteredJobs();
	chips(
		$("job-zones"),
		[
			{ value: "", label: "All areas", count: inAllZones.length },
			...JOB_ZONES.filter(
				(zone, index) => index < 3 || data.jobs.some((job) => job.zone === zone),
			).map((zone) => ({
				value: zone,
				label: zoneLabel(zone),
				count: inAllZones.filter((job) => job.zone === zone).length,
			})),
		],
		jobState.zone,
		(zone) => {
			jobState.zone = zone;
			jobState.shown = JOBS_PER_PAGE;
			renderJobs();
		},
	);
	$("jobs-note").textContent =
		`${data.jobs.length} open, ${data.jobs.filter(isNew).length} posted in the last 7 days`;
	const employers = data.sources.filter((source) => source.kind === "jobs");
	const notRead = employers.filter((source) => source.failed).length;
	$("jobs-old").hidden = notRead === 0;
	$("jobs-old").textContent =
		`${notRead} of ${employers.length} career sites did not answer on the last update. Some jobs can be missing or closed, so check the employer's page.`;
	$("job-list").replaceChildren(
		...(jobs.length > 0
			? jobs
					.slice(0, isPremium() ? jobState.shown : JOBS_PER_PAGE)
					.map((job) =>
						h(
							"li",
							{ class: "job" },
							h(
								"div",
								{},
								link(job.url, job.title, "job-title"),
								h("p", { class: "muted" }, `${job.employer} · ${job.category} · ${age(job)}`),
							),
							h(
								"div",
								{ class: "tags" },
								isNew(job) && h("span", { class: "tag new" }, "New"),
								zoneTag(job.zone),
							),
						),
					)
			: [
					h(
						"li",
						{ class: "empty" },
						jobState.zone
							? `No listed jobs state ${zoneLabel(jobState.zone)} with these filters. Try “Penang, site not stated” or the Google search below.`
							: "No jobs match these filters.",
					),
				]),
	);
	const nearby = (EMPLOYERS_WITH_SITE[jobState.zone] ?? [])
		.map((employer) => ({
			employer,
			count: data.jobs.filter((job) => job.employer === employer && job.zone === "Penang").length,
		}))
		.filter(({ count }) => count > 0);
	$("job-nearby").replaceChildren(
		...(nearby.length > 0
			? [
					h(
						"p",
						{},
						`These employers have a site in ${jobState.zone}. Their adverts state only “Penang”, so check the site with the employer:`,
					),
					h(
						"div",
						{ class: "row" },
						...nearby.map(({ employer, count }) =>
							h(
								"button",
								{
									type: "button",
									class: "btn ghost small-btn",
									click: () => {
										jobState.zone = "Penang";
										jobState.shown = JOBS_PER_PAGE;
										$<HTMLSelectElement>("job-employer").value = employer;
										renderJobs();
										$("job-employer").focus();
									},
								},
								`${employer} (${count} jobs)`,
							),
						),
					),
				]
			: []),
	);
	$("job-limit").textContent =
		jobs.length > JOBS_PER_PAGE
			? `You see ${JOBS_PER_PAGE} of ${jobs.length} jobs. The full list and the download are in Premium.`
			: "The full job list and the download are in Premium.";
	const left = jobs.length - jobState.shown;
	$("job-more").hidden = left <= 0;
	$("job-more").textContent = `Show more jobs (${left} left)`;
}

function setupJobs(): void {
	fillSelect(
		"job-type",
		data.jobs.map((job) => job.category),
	);
	fillSelect(
		"job-employer",
		data.jobs.map((job) => job.employer),
	);
	for (const id of ["job-search", "job-type", "job-employer"]) {
		$(id).addEventListener("input", () => {
			jobState.shown = JOBS_PER_PAGE;
			renderJobs();
		});
	}
	$("job-more").addEventListener("click", () => {
		const first = jobState.shown;
		jobState.shown += 20;
		renderJobs();
		$("job-list").children[first]?.querySelector("a")?.focus();
	});
	$("job-csv").addEventListener("click", () =>
		download(
			"greenfield-jobs",
			["Title", "Employer", "Area", "Type", "Posted", "Link"],
			filteredJobs().map((job) => [
				job.title,
				job.employer,
				zoneLabel(job.zone),
				job.category,
				job.postedOn ?? "",
				job.url,
			]),
		),
	);
	$("google-jobs").replaceChildren(
		h("p", {}, "More jobs on Google:"),
		h(
			"div",
			{ class: "row" },
			...[...ZONES.slice(0, 3), ...MORE_PLACES].map((place) =>
				link(googleJobs(`factory jobs in ${place}`), place, "btn ghost small-btn"),
			),
		),
	);
	renderJobs();
}

// ---------- Updates and projects ----------
const projectOf = (id: number): Project | undefined =>
	data.projects.find((project) => project.id === id);
const updatesOf = (id: number): Array<Update> =>
	data.updates.filter((update) => update.projectId === id);
const projectLink = (project: Project, text = project.name): HTMLElement =>
	h("a", { class: "project-link", href: `?p=${project.slug}`, "data-project": project.slug }, text);

function updateItem(update: Update, withProject = true): HTMLElement {
	const project = projectOf(update.projectId);
	if (!isPremium()) {
		return h(
			"article",
			{ class: "update" },
			h("h3", {}, project ? projectLink(project, update.headline) : update.headline),
		);
	}
	return h(
		"article",
		{ class: "update" },
		h(
			"p",
			{ class: "meta" },
			withProject && project ? projectLink(project) : null,
			h("time", {}, showDate(update.date)),
			withProject && project ? zoneTag(project.location) : null,
		),
		h("h3", {}, update.headline),
		update.summary && h("p", {}, update.summary),
		update.investment || update.jobs
			? h(
					"p",
					{ class: "facts" },
					[
						update.investment && `Investment: ${update.investment}`,
						update.jobs && `Jobs: ${update.jobs.toLocaleString("en")}`,
					]
						.filter(Boolean)
						.join(" · "),
				)
			: null,
		update.origin === "auto"
			? h(
					"p",
					{ class: "small" },
					link(update.url, `Source: ${update.source ?? "article"}`),
					" · Read by AI",
				)
			: h("p", { class: "small muted" }, "From the original tracker"),
	);
}

const projectState = { zone: "" };
function filteredProjects(ignoreZone = false): Array<Project> {
	const text = $<HTMLInputElement>("project-search").value.trim().toLowerCase();
	const company = $<HTMLSelectElement>("project-company").value;
	const sector = $<HTMLSelectElement>("project-sector").value;
	const origin = $<HTMLSelectElement>("project-origin").value;
	return data.projects.filter(
		(project) =>
			(ignoreZone || !projectState.zone || groupOf(project) === projectState.zone) &&
			(!company || project.name === company) &&
			(!sector || project.sector === sector) &&
			(!origin || project.origin === origin) &&
			(!text ||
				[
					project.name,
					project.sector,
					project.phase,
					// A Free search must not match text that the Free view hides.
					...(isPremium()
						? [
								project.status,
								project.news,
								...updatesOf(project.id).map((update) => update.headline),
							]
						: []),
				]
					.join(" ")
					.toLowerCase()
					.includes(text)),
	);
}

const fact = (label: string, value: string | number | null): HTMLElement =>
	h(
		"div",
		{},
		h("dt", {}, label),
		h(
			"dd",
			{},
			value === null || value === ""
				? "Not stated"
				: typeof value === "number"
					? value.toLocaleString("en")
					: value,
		),
	);
const facts = (project: Project): HTMLElement =>
	h(
		"dl",
		{ class: "facts-grid" },
		fact("Sector", project.sector),
		fact("Phase", project.phase),
		isPremium() && fact("Investment", project.investment),
		isPremium() && fact("Est. jobs", project.jobs),
	);

const unlockButton = (): HTMLElement =>
	h(
		"button",
		{ type: "button", class: "btn ghost small-btn", "data-unlock": true },
		"Unlock Premium",
	);

function projectCard(project: Project): HTMLElement {
	const latest = updatesOf(project.id).find((update) => update.origin === "auto");
	return h(
		"article",
		{ class: "card", "data-zone": project.location },
		h("div", { class: "tags" }, zoneTag(project.location), project.origin === "auto" && autoTag()),
		h("h2", {}, projectLink(project)),
		isPremium() && h("p", { class: "status" }, project.status),
		facts(project),
		isPremium()
			? h(
					"p",
					{ class: "card-news" },
					h("strong", {}, latest ? `${showDate(latest.date)}: ` : "News: "),
					latest?.headline ?? project.news ?? "",
				)
			: unlockButton(),
	);
}

function renderProjects(): void {
	const inAllZones = filteredProjects(true);
	const projects = filteredProjects();
	chips(
		$("project-zones"),
		[
			{ value: "", label: "All areas", count: inAllZones.length },
			...ZONES.map((zone) => ({
				value: zone,
				label: zoneLabel(zone),
				count: inAllZones.filter((project) => groupOf(project) === zone).length,
			})),
		],
		projectState.zone,
		(zone) => {
			projectState.zone = zone;
			renderProjects();
		},
	);
	$<HTMLInputElement>("project-search").placeholder = isPremium()
		? "Company, sector or news"
		: "Company or sector";
	$("project-count").textContent = `${projects.length} of ${data.projects.length} projects`;
	$("project-list").replaceChildren(
		...(projects.length > 0
			? projects.map(projectCard)
			: [h("p", { class: "empty" }, "No projects match these filters.")]),
	);
}

function milestoneTable(project: Project): HTMLElement | null {
	const rows = data.milestones.filter((milestone) => milestone.projectId === project.id);
	if (rows.length === 0 || !isPremium()) {
		return null;
	}
	return h(
		"section",
		{},
		h("h3", {}, "Milestones"),
		h(
			"div",
			{ class: "table-wrap", tabindex: "0", role: "region", "aria-label": "Milestones" },
			h(
				"table",
				{},
				h(
					"thead",
					{},
					h(
						"tr",
						{},
						...["Milestone", "Target", "Actual", "Status"].map((name) =>
							h("th", { scope: "col" }, name),
						),
					),
				),
				h(
					"tbody",
					{},
					...rows.map((row) =>
						h(
							"tr",
							{},
							h("td", {}, row.name),
							h("td", {}, row.target),
							h("td", {}, row.actual),
							h(
								"td",
								{},
								h(
									"span",
									{ class: `state ${row.status.toLowerCase().replaceAll(" ", "-")}` },
									row.status,
								),
							),
						),
					),
				),
			),
		),
	);
}

const dialog = $<HTMLDialogElement>("detail");
function showProject(slug: string): void {
	const project = data.projects.find((entry) => entry.slug === slug);
	if (!project) {
		return toast("This project is not in the tracker.");
	}
	const premium = isPremium();
	const updates = premium ? updatesOf(project.id) : [];
	const jobs = premium
		? data.jobs.filter((job) => project.name.toLowerCase().startsWith(job.employer.toLowerCase()))
		: [];
	const share = `${location.origin}/?p=${project.slug}`;
	$("detail-body").replaceChildren(
		h(
			"div",
			{ class: "detail" },
			h(
				"div",
				{ class: "detail-top" },
				h(
					"div",
					{ class: "tags" },
					zoneTag(project.location),
					project.origin === "auto" && autoTag(),
				),
				h(
					"button",
					{ type: "button", class: "icon-btn", "aria-label": "Close", click: () => dialog.close() },
					"✕",
				),
			),
			h("h2", { id: "detail-h" }, project.name),
			premium && h("p", { class: "status" }, project.status),
			facts(project),
			!premium &&
				h(
					"div",
					{ class: "lock" },
					h("p", {}, "Investment, jobs, milestones, news and sources are in Premium."),
					h("button", { type: "button", class: "btn", "data-unlock": true }, "Unlock Premium"),
				),
			premium && project.news && h("p", { class: "original" }, project.news),
			project.origin === "core" && !project.verified
				? h("p", { class: "small muted" }, "The exact site is not confirmed.")
				: null,
			project.origin === "auto"
				? h(
						"p",
						{ class: "small muted" },
						`Found by the daily AI search on ${showDate(project.detectedOn)}.${premium ? " Check the source before you use it." : ""}`,
					)
				: null,
			milestoneTable(project),
			updates.length > 0 &&
				h(
					"section",
					{},
					h("h3", {}, "Progress"),
					h("div", { class: "timeline" }, ...updates.map((update) => updateItem(update, false))),
				),
			jobs.length > 0 &&
				h(
					"section",
					{},
					h("h3", {}, `Open jobs (${jobs.length})`),
					h(
						"ul",
						{ class: "plain" },
						...jobs
							.slice(0, 12)
							.map((job) =>
								h(
									"li",
									{},
									link(job.url, job.title),
									h("span", { class: "muted" }, ` · ${age(job)}`),
								),
							),
					),
				),
			h(
				"div",
				{ class: "row" },
				h("button", { type: "button", class: "btn", click: () => void copy(share) }, "Copy link"),
				link(
					googleJobs(`${project.name} jobs ${project.location}`),
					"Search jobs on Google",
					"btn ghost",
				),
			),
		),
	);
	if (!dialog.open) {
		dialog.showModal();
	}
	dialog.scrollTop = 0;
}

async function copy(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		toast("Link copied.");
	} catch {
		toast(text);
	}
}

let toastTimer = 0;
function toast(text: string): void {
	// A modal dialog covers the page, so the message must sit inside it.
	(dialog.open ? dialog : document.body).append($("toast"));
	$("toast").textContent = text;
	$("toast").hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => ($("toast").hidden = true), 4000);
}

/** Save rows as CSV. A leading = + - @ is made harmless, because spreadsheets run it as a formula. */
function download(name: string, head: Array<string>, rows: Array<Array<string | number>>): void {
	const cell = (value: string | number): string =>
		`"${String(value)
			.replace(/^([=+\-@\t])/, "'$1")
			.replaceAll('"', '""')}"`;
	const url = URL.createObjectURL(
		new Blob([`\uFEFF${[head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}`], {
			type: "text/csv",
		}),
	);
	h("a", { href: url, download: `${name}-${data.today}.csv` }).click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupProjects(): void {
	fillSelect(
		"project-company",
		data.projects.map((project) => project.name),
	);
	fillSelect(
		"project-sector",
		data.projects.map((project) => project.sector),
	);
	for (const id of ["project-search", "project-company", "project-sector", "project-origin"]) {
		$(id).addEventListener("input", renderProjects);
	}
	$("see-auto").addEventListener("click", () => {
		$<HTMLSelectElement>("project-origin").value = "auto";
		renderProjects();
	});
	$("project-csv").addEventListener("click", () =>
		download(
			"greenfield-projects",
			[
				"Company",
				"Area",
				"Sector",
				"Status",
				"Phase",
				"Investment",
				"Est. jobs",
				"Type",
				"Latest news",
			],
			filteredProjects().map((project) => [
				project.name,
				zoneLabel(project.location),
				project.sector,
				project.status,
				project.phase,
				project.investment ?? "",
				project.jobs ?? "",
				project.origin === "core" ? "Original" : "Auto-detected",
				updatesOf(project.id)[0]?.headline ?? project.news ?? "",
			]),
		),
	);
	renderProjects();
}

function renderHome(): void {
	const found = data.updates.filter((update) => update.origin === "auto");
	const progress = found.filter((update) => projectOf(update.projectId)?.origin === "core");
	$("home-updates").replaceChildren(
		...(progress.length > 0 ? progress : data.updates.filter((update) => update.origin === "core"))
			.slice(0, isPremium() ? 4 : FREE_ITEMS)
			.map((update) => updateItem(update)),
	);
	const fresh = found.filter((update) => projectOf(update.projectId)?.origin === "auto");
	$("home-new").replaceChildren(
		...(fresh.length > 0
			? isPremium()
				? fresh.slice(0, 4).map((update) => updateItem(update))
				: [...new Set(fresh.map((update) => projectOf(update.projectId)))]
						.filter((project) => project !== undefined)
						.slice(0, FREE_ITEMS)
						.map((project) =>
							h(
								"article",
								{ class: "update" },
								h("h3", {}, projectLink(project)),
								h("div", { class: "tags" }, zoneTag(project.location)),
							),
						)
			: [h("p", { class: "empty" }, "No new projects yet. The tracker searches every morning.")]),
	);
	$("update-list").replaceChildren(...data.updates.map((update) => updateItem(update)));

	const core = data.projects.filter((project) => project.origin === "core");
	const total = (label: string, count: number, zone = ""): HTMLElement =>
		h(
			"div",
			{ class: "total", "data-zone": zone },
			h("strong", {}, String(count)),
			h("span", {}, label),
		);
	$("totals").replaceChildren(
		total("Active projects", core.length),
		...ZONES.slice(0, 3).map((zone) =>
			total(`${zone} sites`, core.filter((project) => groupOf(project) === zone).length, zone),
		),
		total("Auto-detected since", data.projects.length - core.length, "auto"),
	);

	const updated = new Date(data.updatedAt ?? data.createdAt);
	const when = updated.toLocaleString("en-GB", {
		timeZone: "Asia/Kuala_Lumpur",
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	$("fresh").textContent = `Updated ${when} (Malaysia time). Next update: 6:00 in the morning.`;
	$("sources").replaceChildren(
		h("strong", {}, "Sources checked. "),
		data.sources
			.map(
				(source) =>
					`${source.name}${source.failed ? ` (not available, last read ${showDate(source.lastOk) || "never"})` : ""}`,
			)
			.join(", ") || "None yet",
		".",
	);
}

// ---------- Actions, print, navigation ----------
function setupActions(): void {
	const read = (): Array<number> => {
		try {
			const saved: unknown = JSON.parse(localStorage.getItem("completedActions") ?? "[]");
			return Array.isArray(saved) ? saved.filter((value) => typeof value === "number") : [];
		} catch {
			return [];
		}
	};
	const boxes = [...document.querySelectorAll<HTMLInputElement>("[data-action]")];
	const count = (): void =>
		void ($("action-count").textContent =
			`${boxes.filter((box) => box.checked).length} of ${boxes.length} done`);
	const saved = read();
	for (const box of boxes) {
		box.checked = saved.includes(Number(box.dataset.action));
		box.addEventListener("change", () => {
			try {
				localStorage.setItem(
					"completedActions",
					JSON.stringify(
						boxes.filter((entry) => entry.checked).map((entry) => Number(entry.dataset.action)),
					),
				);
			} catch {
				toast("This browser does not save ticks.");
			}
			count();
		});
	}
	count();
}

function setupPrint(): void {
	// The printed report has every project with its milestones, as in the original page.
	addEventListener("beforeprint", () => {
		if (!data) {
			return;
		}
		$("print").replaceChildren(
			h("h1", {}, "Greenfield Factory Project Tracker"),
			h(
				"p",
				{},
				`Kulim, Batu Kawan and Bayan Lepas · ${showDate(data.today)} · Prepared by Mohamad Firdaus Daud`,
			),
			...data.projects.map((project) =>
				h(
					"section",
					{},
					h(
						"h2",
						{},
						`${project.name} (${zoneLabel(project.location)})${project.origin === "auto" ? ", auto-detected" : ""}`,
					),
					isPremium() && h("p", {}, project.status),
					facts(project),
					isPremium() && h("p", {}, project.news ?? ""),
					milestoneTable(project),
				),
			),
		);
	});
	for (const button of document.querySelectorAll("[data-print]")) {
		button.addEventListener("click", () => print());
	}
}

function showTab(): void {
	const panels = [...document.querySelectorAll<HTMLElement>("[data-panel]")];
	const id = panels.some((panel) => `#${panel.id}` === location.hash)
		? location.hash.slice(1)
		: "home";
	const changed = panels.some((panel) => !panel.hidden && panel.id !== id);
	for (const panel of panels) {
		panel.hidden = panel.id !== id;
	}
	for (const tab of document.querySelectorAll<HTMLElement>("[data-tab]")) {
		if (tab.dataset.tab === id) {
			tab.setAttribute("aria-current", "page");
		} else {
			tab.removeAttribute("aria-current");
		}
	}
	if (changed) {
		scrollTo(0, 0);
	}
}

function setupNavigation(): void {
	addEventListener("hashchange", () => location.hash !== "#main" && showTab());
	showTab();

	const openFromAddress = (): void => {
		const slug = new URLSearchParams(location.search).get("p");
		if (slug) {
			showProject(slug);
		} else if (dialog.open) {
			dialog.close();
		}
	};
	document.addEventListener("click", (event) => {
		const target = (event.target as HTMLElement).closest<HTMLElement>("[data-project]");
		if (!target?.dataset.project || event.ctrlKey || event.metaKey || event.shiftKey) {
			return;
		}
		event.preventDefault();
		history.pushState(null, "", `?p=${target.dataset.project}${location.hash}`);
		openFromAddress();
	});
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	dialog.addEventListener(
		"close",
		() => location.search && history.replaceState(null, "", `/${location.hash}`),
	);
	addEventListener("popstate", openFromAddress);
	openFromAddress();
}

$("theme").addEventListener("click", () => {
	const root = document.documentElement;
	const dark = root.dataset.theme
		? root.dataset.theme === "dark"
		: matchMedia("(prefers-color-scheme: dark)").matches;
	root.dataset.theme = dark ? "light" : "dark";
	try {
		localStorage.setItem("theme", root.dataset.theme);
	} catch {
		// The choice then lasts for this visit only.
	}
});

setupActions();
setupPrint();
showTab();
try {
	const response = await fetch("/api/snapshot");
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	data = (await response.json()) as Snapshot;
	// "New" and "days ago" follow the reader's date, also if the last update is old.
	data.today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
	renderHome();
	setupJobs();
	setupProjects();
	setupNavigation();
	setupUnlock(() => {
		renderHome();
		renderJobs();
		renderProjects();
		const slug = new URLSearchParams(location.search).get("p");
		if (slug && dialog.open) {
			showProject(slug);
		}
	});
} catch (error) {
	console.error(error);
	$("fresh").textContent = "The data did not load. Check your connection, then reload the page.";
	addEventListener("hashchange", showTab);
}
