import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

describe('package.json scripts (mod system plan S1.1, S1.9)', () => {
	it('npm test runs the three vitest projects: root, then no-pack, then shipped (flag off)', () => {
		// Catches a project dropped from `npm test`: its parity tests would then never run in the gate.
		expect(pkg.scripts.test).toBe('vitest run && vitest run -c vitest.nopack.config.ts && vitest run -c vitest.shipped.config.ts');
	});

	it('pretest and predev always rebuild the atlas, so a stale atlas can never hide a missing pack tile', () => {
		// Catches the hook dropped: a shipped pack's tiles missing from a left-over atlas fail the tests (or crash the dev server).
		expect(pkg.scripts.pretest).toBe('npm run build-atlas');
		expect(pkg.scripts.predev).toBe('npm run build-atlas');
	});

	it('e2e:siege runs scripts/siege-e2e.ts, which needs its own scratch folder and runs the production shape', () => {
		// Catches the script dropped from package.json (the gate item 7 would silently skip it) or a dev-flag build behind it.
		expect(pkg.scripts['e2e:siege']).toBe('tsx scripts/siege-e2e.ts');
		const src = readFileSync('scripts/siege-e2e.ts', 'utf8');
		expect(src).toContain('MODS_E2E_SCRATCH');
		expect(src).toContain("MC_DEVPACK: ''");
		expect(src).toContain('--mute-audio');
	});

	it('the golden capture sets MC_NO_SHIPPED=1 itself', () => {
		expect(pkg.scripts['capture:golden']).toBe('MC_NO_SHIPPED=1 tsx scripts/capture-nopack-golden.ts');
	});

	it('dev:devpack builds the test pack atlas, then starts Vite with the flag on and all three network variables blank', () => {
		// Catches a dev build that talks to the production API or save server from a developer's machine.
		const s = pkg.scripts['dev:devpack'];
		expect(s).toContain('MC_DEVPACK=test tsx scripts/build-atlas.ts --devpack');
		expect(s).toContain('&&');
		const vite = s.split('&&')[1];
		expect(vite).toContain('MC_DEVPACK=test');
		for (const v of ['VITE_MINICRAFT_API_URL', 'VITE_MINICRAFT_MP_URL', 'VITE_MINICRAFT_MP_TOKEN']) expect(vite, v).toMatch(new RegExp(`${v}=(\\s|$)`));
		expect(vite.trim().endsWith('vite')).toBe(true);
	});

	it('gen-mod-ids runs the generator', () => {
		expect(pkg.scripts['gen-mod-ids']).toBe('tsx scripts/gen-mod-ids.ts');
	});

	it('postbuild checks dist/ for the test pack, so an exported MC_DEVPACK=test cannot ship through `npm run build`', () => {
		expect(pkg.scripts.postbuild).toBe('tsx scripts/check-dist.ts --site-only');
	});

	it('the production build never passes the dev flag', () => {
		// The test pack must not reach dist/: prebuild, build and build-atlas have no --devpack and no MC_DEVPACK.
		for (const k of ['prebuild', 'build', 'build-atlas', 'build:bot']) expect(pkg.scripts[k], k).not.toMatch(/devpack|MC_DEVPACK/i);
	});

	it('every script that starts a dev server rebuilds the atlas first (the one on disk goes stale)', () => {
		// Catches a smoke, perf or e2e script served over a left-over atlas: once a pack ships, that crashes every world.
		const starters = readdirSync('scripts').filter((f) => f.endsWith('.ts') && /spawn\([^)]*\[\s*'vite'/.test(readFileSync(`scripts/${f}`, 'utf8')));
		expect(starters.length).toBeGreaterThanOrEqual(10);
		for (const f of starters) {
			const src = readFileSync(`scripts/${f}`, 'utf8');
			// mods-e2e builds the DEVPACK atlas itself (and puts the normal one back at the end); capture-nopack-golden builds the no-ship one.
			const own = f === 'mods-e2e.ts' ? /build-atlas\.ts', '--devpack'/ : f === 'capture-nopack-golden.ts' ? /MC_NO_SHIPPED/ : /buildNormalAtlas\(\);/;
			expect(src, f).toMatch(own);
		}
	});
});
