import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
	// Mod system spec §3.1: the root project always has the test pack. The no-pack project (vitest.nopack.config.ts) does not.
	define: { __MC_DEVPACK__: true },
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts', 'api/src/**/*.test.ts', 'mods/**/*.test.ts'],
		// A custom `exclude` replaces the defaults, so spread them. *.nopack.test.ts runs in the second project, *.shipped.test.ts in the third.
		exclude: [...configDefaults.exclude, '**/*.nopack.test.ts', '**/*.shipped.test.ts'],
		globals: false,
		// Local-time rules (schedule gate, day rollover) must be tested in a zone
		// where local and UTC dates differ, or a UTC-getter build passes in CI.
		env: { TZ: 'America/Toronto' },
		// src/engine/world/v3/** map tests hold ≈ 340 MB each; cap parallel workers.
		maxWorkers: 2,
	},
});
