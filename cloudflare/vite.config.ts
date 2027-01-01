import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	// TRACKER_STATE: optional short folder for local data. Windows needs it if the project path is very long.
	plugins: [
		cloudflare(
			process.env["TRACKER_STATE"] ? { persistState: { path: process.env["TRACKER_STATE"] } } : {},
		),
	],
	fmt: { useTabs: true },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
		options: { typeAware: true, typeCheck: true },
		// These rules are about taste, or ask for casts that the Workers and browser types do not allow.
		rules: {
			"@nkzw/no-instanceof": "off",
			"quality/no-array-filter-map": "off",
			"quality/no-conditional-empty-object-spread": "off",
			"quality/no-chained-type-assertions": "off",
			"unicorn/consistent-function-scoping": "off",
			"typescript/no-unsafe-type-assertion": "off",
		},
		overrides: [
			{ files: ["web/**", "scripts/**"], rules: { "no-console": "off" } },
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				// cf only reads the entrypoint's path and doesn't load the module.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
		],
	},
});
