/**
 * The host build (`npm run build:modhost`, spec C section 7.7): ONE ESM bundle for Node 22, `dist-modhost/modhost.mjs`, built from the game's own
 * modules by the SDK's config (the same import guard, the same env isolation, the dev-pack define false). The entry is
 * `packages/minicraft-bot/src/modhost.ts`; `scripts/modhost.ts` is only a dev runner.
 */
import { defineConfig, type UserConfig } from 'vite';
import { resolve } from 'node:path';
import { PKG_ROOT, REPO_ROOT, botConfig } from './vite.config';

export type ModhostConfigOptions = {
	/** The entry module (default: src/modhost.ts). Tests pass temp fixtures. */
	entry?: string;
	/** Directories the guard admits besides the allow-list (tests only). */
	extraAllowed?: string[];
	/** false: build in memory (tests). */
	write?: boolean;
	/** The output folder (default: dist-modhost at the repo root). */
	outDir?: string;
};

export function modhostConfig(opts: ModhostConfigOptions = {}): UserConfig {
	const base = botConfig({
		entry: opts.entry ?? resolve(PKG_ROOT, 'src/modhost.ts'),
		...(opts.extraAllowed !== undefined ? { extraAllowed: opts.extraAllowed } : {}),
		...(opts.write !== undefined ? { write: opts.write } : {}),
		outDir: opts.outDir ?? resolve(REPO_ROOT, 'dist-modhost'),
	});
	return { ...base, build: { ...base.build, rollupOptions: { output: { format: 'es', entryFileNames: 'modhost.mjs' } } } };
}

export default defineConfig(modhostConfig());
