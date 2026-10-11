import { defineConfig } from 'vitest/config';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// The Node host's suite (`npm run test:bot` runs it after the default config). It reads the test pack's blocks, so it carries the same
// dev-pack define as the root `vitest.config.ts`. The default SDK config excludes `*.devpack.test.ts`.
export default defineConfig({
	root: here,
	define: { __MC_DEVPACK__: true },
	test: {
		environment: 'node',
		include: ['test/**/*.devpack.test.ts'],
		globals: false,
		env: { TZ: 'America/Toronto' },
		testTimeout: 60_000,
		hookTimeout: 60_000,
		maxWorkers: 2,
	},
});
