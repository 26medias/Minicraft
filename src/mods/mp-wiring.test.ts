// Spec C section 8 and plan C3a.4: source scans of the multiplayer wiring. main.ts is one big function with no unit harness, so these pin the
// rules that a rename or a copy could break without any other test noticing.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const main = readFileSync('src/main.ts', 'utf8');

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(p);
		return p.endsWith('.ts') ? [p] : [];
	});
}

describe('markers: the M map gets the mod markers, the minimap does not', () => {
	it('no minimap module imports mp-link, and none mentions the mod markers', () => {
		const minimap = files('src').filter((f) => /\/minimap[^/]*\.ts$/.test(f) && !f.endsWith('.test.ts'));
		expect(minimap.length).toBeGreaterThanOrEqual(2);   // the scan really sees the minimap files
		for (const f of minimap) {
			const src = readFileSync(f, 'utf8');
			expect(src, f).not.toMatch(/mp-link/);
			expect(src, f).not.toMatch(/modMarkers|ModMarker|markers\(\)/);
		}
	});

	it('main.ts passes the link markers to WorldMap.draw, and the minimap update gets none', () => {
		const draw = main.match(/worldMap\.draw\(([^\n]*)\);/);
		expect(draw).not.toBeNull();
		expect(draw![1]).toMatch(/[lL]ink\??\.markers\(\)/);
		const mini = main.match(/minimap\.update\(([^\n]*)\);/);
		expect(mini).not.toBeNull();
		expect(mini![1]).not.toMatch(/[mM]arkers\(\)/);
		expect(mini![1]).not.toMatch(/[lL]ink/);
	});
});

describe('zero cost: no link object without a listed pack', () => {
	it('main.ts makes the link only with buildMpLink, inside the multiplayer branch', () => {
		expect(main).toMatch(/buildMpLink\(/);
		expect(main).not.toMatch(/new MpModLink\(/);
		const at = main.indexOf('buildMpLink(');
		const before = main.slice(Math.max(0, at - 1200), at);
		expect(before).toMatch(/\bmp\b/);   // guarded by the session
	});

	it('the mod frames go to the link with optional chaining, so a null link costs one test and no call', () => {
		for (const call of ['onFrame', 'onHost', 'onReset']) expect(main, call).toMatch(new RegExp(`[lL]ink\\?\\.${call}\\(`));
		expect(main).toMatch(/mpModLink !== null\) mpModLink\.onMods\(/);   // a `mods` message with no link builds one only when the world lists a pack
	});
});

describe('away: the four reasons reach computeAway from main.ts (rule C31)', () => {
	const away = main.match(/const pushMpAway = \(\): void => \{([\s\S]*?)\n\t\t\};/);

	it('pushMpAway passes the hidden tab, the open Esc menu, the play-time freeze and the lost connection', () => {
		expect(away).not.toBeNull();
		const body = away![1];
		expect(body).toMatch(/tabHidden: document\.visibilityState !== 'visible'/);
		expect(body).toMatch(/escOpen: pauseOpen\b/);                        // an open Esc menu counts as away
		expect(body).toMatch(/playTimeFrozen: loop\.frozenByTimer/);
		expect(body).toMatch(/connected: !loop\.mpDisconnected/);
	});

	it('every change of the Esc menu goes through updatePaused, which pushes the away flag', () => {
		const paused = main.match(/const updatePaused = \(\) => \{([\s\S]*?)\n\t\t\};/);
		expect(paused).not.toBeNull();
		expect(paused![1]).toMatch(/\bpushMpAway\(\)/);
		expect(paused![1]).toMatch(/pauseOpen/);
	});
});

describe('the craft mark: main.ts adds the recipe id to the research list and saves', () => {
	it('markCrafted adds to player.research once and marks the save dirty', () => {
		const mark = main.match(/markCrafted: \(recipe\) => \{([\s\S]*?)\n\t\t\t\t\},/);
		expect(mark).not.toBeNull();
		expect(mark![1]).toMatch(/if \(player\.research\.has\(recipe\)\) return;/);
		expect(mark![1]).toMatch(/player\.research\.add\(recipe\);/);
		expect(mark![1]).toMatch(/autosave\.markDirty\(\);/);
	});

	it('a craft reaches the link after applyCraft (the link marks, then sends)', () => {
		expect(main).toMatch(/applyCraft\(player, recipe[\s\S]{0,900}mpModLink\?\.sendCraft\(recipeId, out\.kind\)/);
	});
});
