import { defineConfig } from 'vitest/config';

// The "shipped, flag off" project (siege spec §10.2): the production shape WITH the packs that ship (`src/mods/shipped.ts`), the
// dev flag off, no alias. A world that has them but none switched on must equal the no-pack golden for everything the core sees
// (block ids, recipes, tabs, rows, names). Runs only *.shipped.test.ts.
export default defineConfig({
	define: { __MC_DEVPACK__: false },
	test: {
		environment: 'node',
		include: ['src/**/*.shipped.test.ts'],
		globals: false,
		env: { TZ: 'America/Toronto' },
		maxWorkers: 2,
	},
});
