import { DailyUpdate } from "./daily.ts";
import type { DailyParams } from "./daily.ts";

import { saveLead } from "./leads.ts";

export { DailyUpdate };

const HEADERS = {
	"Content-Type": "application/json; charset=utf-8",
	"X-Content-Type-Options": "nosniff",
};

const NOT_FOUND = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Page not found | Greenfield Tracker</title><body style="font-family:system-ui;padding:2rem"><h1>Page not found</h1><p><a href="/">Go to the tracker</a></p></body></html>`;

export default {
	async fetch(request, env): Promise<Response> {
		const { pathname } = new URL(request.url);

		if (pathname === "/api/snapshot" && (request.method === "GET" || request.method === "HEAD")) {
			const json = await env.DB.prepare("SELECT json FROM snapshot WHERE id = 1").first<string>(
				"json",
			);
			if (!json) {
				return new Response('{"error":"No data yet"}', {
					status: 503,
					headers: { ...HEADERS, "Cache-Control": "no-store" },
				});
			}
			return new Response(json, {
				headers: { ...HEADERS, "Cache-Control": "public, max-age=300" },
			});
		}

		// Write only. No route reads, lists or exports leads.
		if (pathname === "/api/leads" && request.method === "POST") {
			return saveLead(request, env);
		}

		// Only the development server sets ALLOW_MANUAL_RUN. The public site has no way to start a run.
		if (env.ALLOW_MANUAL_RUN === "yes" && pathname === "/dev/run" && request.method === "POST") {
			const instance = await env.DAILY.create({ params: await request.json<DailyParams>() });
			return Response.json({ id: instance.id });
		}

		return new Response(NOT_FOUND, {
			status: 404,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});
	},
} satisfies ExportedHandler<Env>;
