// Shared by every script that starts a dev server (e2e, perf, smoke): rebuild the NORMAL atlas first (siege spec §10.2).
// The atlas on disk is gitignored and goes stale: once a pack ships, a bundle served over an atlas without that pack's tiles crashes
// every world ("Atlas missing tile ..."). Always the normal build: no --devpack, and MC_NO_SHIPPED is cleared so a shell that
// exported it cannot leave the shipped packs' tiles out.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function buildNormalAtlas(): void {
	const r = spawnSync('npx', ['tsx', 'scripts/build-atlas.ts'], { cwd: ROOT, env: { ...process.env, MC_NO_SHIPPED: '', MC_DEVPACK: '' }, stdio: 'inherit' });
	if (r.status !== 0) throw new Error('the atlas did not build (scripts/build-atlas.ts)');
}
