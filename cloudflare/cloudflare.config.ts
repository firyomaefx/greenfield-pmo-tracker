import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "greenfieldtracker",
		compatibilityDate: "2026-12-17",
		entrypoint,
		cache: { enabled: true },
		domains: ["greenfield.duitpoket.fun"],
		// The first address stays active, so older links still work.
		workersDev: true,
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: false },
			issues: { enabled: true },
		},
		env: {
			DB: bindings.d1({ id: "a32d6814-4a9a-4e6f-ba50-eb1b22c865a8", name: "greenfieldtracker" }),
			AI: bindings.ai({ dev: { remote: true } }),
			// Private: no public address. It holds the resumes of the Premium survey.
			RESUMES: bindings.r2({ name: "greenfield-resumes" }),
			LEAD_LIMIT: bindings.rateLimit({ namespace: "7301", simple: { limit: 5, period: 60 } }),
			DAILY: bindings.workflow({
				name: "greenfieldtracker-daily",
				worker: "greenfieldtracker",
				exportName: "DailyUpdate",
			}),
			// "yes" only on the development server. See src/index.ts.
			ALLOW_MANUAL_RUN: bindings.text(mode === "development" ? "yes" : "no"),
		},
		exports: {
			DailyUpdate: exports.workflow({
				name: "greenfieldtracker-daily",
				// 22:00 UTC is 06:00 in Malaysia. Once per day.
				schedules: ["0 22 * * *"],
			}),
		},
	},
}));
