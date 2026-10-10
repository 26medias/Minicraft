import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import pack from './pack';
import { probeCalls, resetProbeCalls } from './rules';
import { checkPack, defaultContext } from '../../src/mods/check';
import { packBlocks } from '../../src/mods/registry';
import type { ModApi } from '../../src/mods/types';

describe('the test pack (spec §3.1)', () => {
	it('is named probe in folder _test with dev ids 65000-65099 and tiles probe_*', () => {
		expect(pack.name).toBe('probe');
		expect(pack.idRange).toEqual([65000, 65099]);
		expect(Object.keys(pack.derivedTextures).every((t) => t.startsWith('probe_'))).toBe(true);
		expect(Object.keys(pack.derivedTextures)).toHaveLength(12 + 6 + 1);
	});

	it('has a facing shooter, an empty-only mine and a plain item-only ingredient', () => {
		const forms = Object.fromEntries(pack.blocks.map((b) => [b.name, [b.form, b.itemOnly]]));
		expect(forms).toEqual({ probe_shooter: ['facing', false], probe_mine: ['empty-only', false], probe_ingredient: ['plain', true] });
	});

	it('has one research (tier 1) on a research tab, and a defence tab', () => {
		expect(pack.research.map((r) => [r.id, r.tier])).toEqual([['probe_research', 1]]);
		expect(pack.craftTabs.map((t) => t.id)).toEqual(['research', 'defence']);
		expect(pack.usesTreasure).toBe(true);
		expect(pack.trackedBlocks).toEqual(['probe_shooter']);
	});

	it('the shooter recipe requires the research and uses the ingredient and a cheap core block (dirt) as inputs', () => {
		// The end-to-end run mines dirt, learns the research (which gives the ingredient), then crafts the shooter.
		const r = pack.recipes.find((x) => x.id === 'probe_shooter')!;
		expect(r.requires).toEqual(['probe_research']);
		expect(r.needs.flatMap((n) => n.anyOf).sort()).toEqual(['dirt', 'probe_ingredient']);
		expect(r.output).toEqual({ kind: 'block', name: 'probe_shooter', count: 1 });
		expect(pack.research[0].needs.flatMap((n) => n.anyOf)).toEqual(['dirt']);
	});

	it('passes the pack check as a dev pack, and its 11 ids are the ids.json ids', () => {
		expect(checkPack(pack, defaultContext(), { dev: true })).toEqual([]);
		expect(packBlocks([pack]).map((b) => b.id)).toEqual([65000, 65001, 65002, 65003, 65004, 65005, 65006, 65007, 65008, 65009, 65010]);
	});

	it('every tile source is a real, textured PNG that exists (the texture tests run grey-tint checks over them)', () => {
		for (const row of Object.values(pack.derivedTextures)) {
			const size = statSync(`src/assets/blocks/${row.source}.png`).size;
			expect(size, row.source).toBeGreaterThan(200);
		}
	});
});

describe('the test pack\'s rules', () => {
	beforeEach(resetProbeCalls);
	const given: unknown[][] = [];
	const api = { give: (...a: unknown[]) => { given.push(a); return true; } } as unknown as ModApi;

	it('records every hook it gets, in order', () => {
		given.length = 0;
		const inst = pack.rules!().init(api);
		inst.tick?.(100);
		inst.onBlockEdit?.({ kind: 'overflow' });
		inst.onTracked?.({ x: 1, y: 2, z: 3, id: 65000, added: true });
		inst.onJoin?.({ id: 0, key: 'Noah', name: 'Noah', x: 0, y: 0, z: 0 });
		inst.onLeave?.({ id: 0, key: 'Noah', name: 'Noah', x: 0, y: 0, z: 0 });
		inst.dispose?.();
		expect(probeCalls.map((c) => c.hook)).toEqual(['init', 'tick', 'onBlockEdit', 'onTracked', 'onJoin', 'onLeave', 'dispose']);
		expect(probeCalls[1].args).toEqual([100]);
	});

	it('gives 8 probe_ingredient (not on the hotbar) when the research is learned, and for nothing else', () => {
		// Catches a rules() that gives for every craft: the e2e run would have 8 more items per block it crafts.
		given.length = 0;
		const inst = pack.rules!().init(api);
		inst.onCraft?.({ playerId: 0, recipeId: 'probe_shooter', kind: 'block' });
		inst.onCraft?.({ playerId: 0, recipeId: 'other_research', kind: 'research' });
		expect(given).toEqual([]);
		inst.onCraft?.({ playerId: 0, recipeId: 'probe_research', kind: 'research' });
		expect(given).toEqual([[0, 'probe_ingredient', 8, { hotbar: false }]]);
	});
});

/** Every non-test .ts file under mods/. */
function packSources(dir = 'mods'): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		if (e.isDirectory()) return packSources(p);
		return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
	});
}

describe('every pack file keeps the bundler rules (spec §3.1)', () => {
	it('each pack.ts calls definePack as /* @__PURE__ */ definePack(...)', () => {
		// Catches the call losing its mark: Rollup keeps a module whose top level calls a function, so the test pack would ship.
		const packs = packSources().filter((p) => p.endsWith('/pack.ts'));
		expect(packs).toContain('mods/_test/pack.ts');
		expect(packs).toContain('mods/siege/pack.ts');
		for (const p of packs) {
			const src = readFileSync(p, 'utf8');
			const calls = src.match(/definePack\(/g) ?? [];
			const pure = src.match(/\/\* @__PURE__ \*\/ definePack\(/g) ?? [];
			expect(calls.length, p).toBeGreaterThan(0);
			expect(pure.length, p).toBe(calls.length);
		}
	});

	it('the only top-level statement of a pack file that runs code is `export default /* @__PURE__ */ fn()` with no arguments', () => {
		// Catches `const shooter = facingTiles(...)` at the top level, or a pack passed to definePack at the top level
		// with a spread or a property read in it: Rollup keeps those, and the test pack's names reach the production bundle.
		for (const p of packSources().filter((f) => f.endsWith('/pack.ts'))) {
			const src = readFileSync(p, 'utf8');
			const m = /^export default \/\* @__PURE__ \*\/ (\w+)\(\);?$/m.exec(src);
			expect(m, `${p}: export default /* @__PURE__ */ fn()`).not.toBeNull();
			// Top-level (column 0) lines that are not imports, exports, comments, function bodies or blank.
			const code = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
			const bad = code.split('\n').filter((l) => /^[A-Za-z]/.test(l) && !/^(import|export|function|const [A-Z_]+\b)/.test(l));
			expect(bad, p).toEqual([]);
		}
	});

	it('pack files and rules import only src/mods/{types,tiles}, their own files, ids.json, and src/data as types only', () => {
		// Catches a value import of blocks.data or atlas-derive: it cycles through the registry (spec §3.1 import order).
		for (const p of packSources()) {
			const src = readFileSync(p, 'utf8');
			for (const m of src.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gm)) {
				const typeOnly = Boolean(m[1]);
				const spec = m[2];
				const ok = !spec.startsWith('.')
					|| /^(\.\.\/)+src\/mods\/(types|tiles)$/.test(spec)
					|| /^\.\/[\w/.-]*$/.test(spec)
					|| (p.includes('/rules/') && /^\.\.\/[\w-]+$/.test(spec))
					|| (typeOnly && /^(\.\.\/)+src\/data\//.test(spec));
				expect(ok, `${p}: import from '${spec}'`).toBe(true);
			}
		}
	});

	it('only a pack\'s own module imports its ids.json (every folder under mods/)', () => {
		// Catches a rules file or another pack reading a pack's ids: ids are the engine's, and a second reader would drift from gen-mod-ids.
		const folders = readdirSync('mods', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
		expect(folders).toEqual(expect.arrayContaining(['_test', 'siege']));
		const importers = packSources().filter((p) => /ids\.json'/.test(readFileSync(p, 'utf8')));
		expect(importers.sort()).toEqual(folders.map((f) => `mods/${f}/pack.ts`).sort());
		for (const f of folders) expect(existsSync(`mods/${f}/ids.json`), f).toBe(true);
	});
});
