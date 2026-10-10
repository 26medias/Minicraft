import { dirname, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

// The "no pack, nothing changes" project (mod system spec §10): the production shape, flag false, so BLOCKS has no
// pack. Runs only *.nopack.test.ts, which compare live values against src/mods/nopack.golden.json.
//
// Siege spec §10.2: once a pack ships, `src/mods/shipped` is aliased to an empty list here, so these tests keep their UNCHANGED
// golden (the third project, vitest.shipped.config.ts, runs the same promises with the shipped packs on). The alias is a resolver
// plugin because a vite `alias` cannot tell which `./shipped` an import means; this one matches the resolved file only.
const SHIPPED_FILE = resolve('src/mods/shipped');
const EMPTY_SHIPPED = '\0empty-shipped';
const emptyShipped: Plugin = {
	name: 'empty-shipped',
	enforce: 'pre',
	resolveId(source, importer) {
		if (!importer || !source.endsWith('shipped')) return null;
		const file = source.startsWith('.') ? resolve(dirname(importer), source) : source;
		return file === SHIPPED_FILE || file === `${SHIPPED_FILE}.ts` ? EMPTY_SHIPPED : null;
	},
	load(id) {
		return id === EMPTY_SHIPPED ? 'export const SHIPPED_ALL = []; export const SHIPPED_PACKS = [];' : null;
	},
};

export default defineConfig({
	define: { __MC_DEVPACK__: false },
	plugins: [emptyShipped],
	test: {
		environment: 'node',
		include: ['src/**/*.nopack.test.ts'],
		globals: false,
		env: { TZ: 'America/Toronto' },
		maxWorkers: 2,
	},
});
