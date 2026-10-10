import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

describe('package.json scripts (mod system plan S1.1, S1.9)', () => {
	it('npm test runs both vitest projects, root first and the no-pack project second', () => {
		// Catches the no-pack project dropped from `npm test`: the parity tests would then never run in the gate.
		expect(pkg.scripts.test).toBe('vitest run && vitest run -c vitest.nopack.config.ts');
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
});
