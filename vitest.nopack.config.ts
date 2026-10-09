import { defineConfig } from 'vitest/config';

// The "no pack, nothing changes" project (mod system spec §10): the production shape, flag false, so BLOCKS has no
// pack. Runs only *.nopack.test.ts, which compare live values against src/mods/nopack.golden.json.
export default defineConfig({
	define: { __MC_DEVPACK__: false },
	test: {
		environment: 'node',
		include: ['src/**/*.nopack.test.ts'],
		globals: false,
		env: { TZ: 'America/Toronto' },
		maxWorkers: 2,
	},
});
