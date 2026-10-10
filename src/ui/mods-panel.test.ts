// Mod system S8.1, S8.2 (spec §9, ruling A14): the Mods panel's rows, the persistent treasure line, the pack gate (a pure function
// over an injected fetch) and the panel DOM through the small fake DOM. Words for the child: short, no "mod", no "game".
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { TREASURE_TEXT, bagText } from '../game/treasure-grant';
import { buildModsPanel, createCraftView, modsPanelRows, packGateAllows, paintTile, switchPack, treasureLine, MODS_TEXT, type FetchLike, type ModsPanelDeps, type PackSwitchEnv, type TreasureLineState } from './mods-panel';
import { BLOCKS } from '../data/blocks.data';
import { RECIPES } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { Inventory } from './inventory';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;

describe('modsPanelRows', () => {
	it('a compiled pack: its label, blurb and picture (the first block), on or off by the world', () => {
		expect(modsPanelRows([probe], [], true)).toEqual([
			{ name: 'probe', label: 'Probe', blurb: probe.blurb, picture: 'probe_shooter', on: false, absent: false, disabled: false, note: null },
		]);
		expect(modsPanelRows([probe], ['probe'], true)[0]).toMatchObject({ on: true, disabled: false, note: null });
	});

	it('a pack named in the save and not in the build is a greyed "Not in this version" row that is still on', () => {
		const rows = modsPanelRows([probe], ['ghost', 'probe'], true);
		expect(rows.map((r) => r.name)).toEqual(['probe', 'ghost']);
		expect(rows[1]).toEqual({ name: 'ghost', label: 'ghost', blurb: '', picture: null, on: true, absent: true, disabled: true, note: MODS_TEXT.absent });
	});

	it('a name listed twice makes one absent row; a compiled name is never an absent row', () => {
		const rows = modsPanelRows([probe], ['ghost', 'ghost', 'probe'], true);
		expect(rows.filter((r) => r.absent)).toHaveLength(1);
		expect(rows.filter((r) => r.name === 'probe')).toHaveLength(1);
	});

	it('the gate greys a switch that is OFF ("Not ready yet") and never one that is ON', () => {
		expect(modsPanelRows([probe], [], false)[0]).toMatchObject({ on: false, disabled: true, note: MODS_TEXT.notReady });
		expect(modsPanelRows([probe], ['probe'], false)[0]).toMatchObject({ on: true, disabled: false, note: null });
	});

	it('with no compiled pack and nothing in the save there is no row', () => {
		expect(modsPanelRows([], [], true)).toEqual([]);
	});

	it('a pack with no block has no picture', () => {
		const bare: PackDef = { ...probe, name: 'bare', blocks: [] };
		expect(modsPanelRows([bare], [], true)[0].picture).toBeNull();
	});
});

describe('treasureLine (the persistent line; a toast sits under the open Esc menu)', () => {
	const base: TreasureLineState = { packOn: true, treasure: null, onBar: true, inBag: true, key: 'I' };

	it('on the bar: the hotbar words', () => {
		expect(treasureLine(base)).toBe(TREASURE_TEXT.onBar);
	});

	it('in the bag only: the bag words with the live key', () => {
		expect(treasureLine({ ...base, onBar: false })).toBe(bagText('I'));
		expect(treasureLine({ ...base, onBar: false, key: 'E' })).toBe(bagText('E'));
	});

	it('placed (a cell), or nowhere, or the pack off: no line', () => {
		expect(treasureLine({ ...base, treasure: { x: 1, y: 2, z: 3 } })).toBeNull();
		expect(treasureLine({ ...base, onBar: false, inBag: false })).toBeNull();
		expect(treasureLine({ ...base, packOn: false })).toBeNull();
	});

	it('the child words never say "mod" or "game"', () => {
		for (const t of [MODS_TEXT.stays, MODS_TEXT.absent, MODS_TEXT.notReady, MODS_TEXT.on, MODS_TEXT.off, TREASURE_TEXT.onBar, bagText('I')]) {
			expect(t).not.toMatch(/\bmods?\b/i);
			expect(t).not.toMatch(/\bgames?\b/i);
		}
		expect(MODS_TEXT.stays).toBe('Your blocks stay. Monsters stop. Turn it on again any time.');
	});
});

describe('packGateAllows (ruling A14)', () => {
	const json = (status: number, body: unknown): FetchLike => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
	const html: FetchLike = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });

	it('no cloud URL: allowed, and nothing is fetched', async () => {
		const f = vi.fn();
		expect(await packGateAllows(undefined, f as unknown as FetchLike)).toBe(true);
		expect(await packGateAllows('', f as unknown as FetchLike)).toBe(true);
		expect(f).not.toHaveBeenCalled();
	});

	it('asks <api>/health with cache no-store, and a trailing slash does not double', async () => {
		const f = vi.fn(json(200, { modsField: 1 }));
		await packGateAllows('https://api.example/x/', f);
		await packGateAllows('https://api.example/x', f);
		expect(f.mock.calls).toEqual([
			['https://api.example/x/health', { cache: 'no-store' }],
			['https://api.example/x/health', { cache: 'no-store' }],
		]);
	});

	it('JSON with modsField 1: allowed', async () => {
		expect(await packGateAllows('https://a', json(200, { ok: true, modsField: 1 }))).toBe(true);
	});

	it('network failure or CORS (fetch rejects): allowed, because offline play is local', async () => {
		expect(await packGateAllows('https://a', async () => { throw new TypeError('Failed to fetch'); })).toBe(true);
	});

	it('the body read failing on the network (not a JSON syntax error): allowed', async () => {
		const f: FetchLike = async () => ({ ok: true, status: 200, json: async () => { throw new TypeError('network error'); } });
		expect(await packGateAllows('https://a', f)).toBe(true);
	});

	it('an HTML page with status 200 (an old host or a proxy): not ready', async () => {
		expect(await packGateAllows('https://a', html)).toBe(false);
	});

	it('4xx and 5xx: not ready, even if the body says modsField 1', async () => {
		expect(await packGateAllows('https://a', json(404, { error: 'no' }))).toBe(false);
		expect(await packGateAllows('https://a', json(500, { modsField: 1 }))).toBe(false);
		expect(await packGateAllows('https://a', json(503, null))).toBe(false);
	});

	it('JSON without modsField, or with another value, or not an object: not ready', async () => {
		expect(await packGateAllows('https://a', json(200, { ok: true }))).toBe(false);
		expect(await packGateAllows('https://a', json(200, { modsField: 0 }))).toBe(false);
		expect(await packGateAllows('https://a', json(200, { modsField: '1' }))).toBe(false);
		expect(await packGateAllows('https://a', json(200, null))).toBe(false);
		expect(await packGateAllows('https://a', json(200, [1]))).toBe(false);
		expect(await packGateAllows('https://a', json(200, 'modsField'))).toBe(false);
	});
});

// ---- the panel DOM --------------------------------------------------------------------------------------------------

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

type Rig = ReturnType<typeof makeRig>;

function makeRig(opts: { packs?: readonly PackDef[]; enabled?: string[]; gate?: () => Promise<boolean>; treasure?: Partial<TreasureLineState> } = {}) {
	const enabled = [...(opts.enabled ?? [])];
	const calls: Array<[string, boolean]> = [];
	const painted: string[] = [];
	const treasure: TreasureLineState = { packOn: false, treasure: undefined, onBar: false, inBag: false, key: 'I', ...opts.treasure };
	const deps: ModsPanelDeps = {
		packs: opts.packs ?? [probe],
		enabled: () => enabled,
		setPackOn: (name, on) => {
			calls.push([name, on]);
			if (on && !enabled.includes(name)) enabled.push(name);
			if (!on) enabled.splice(enabled.indexOf(name), 1);
			treasure.packOn = enabled.includes('probe');
			if (on && treasure.treasure === undefined) { treasure.treasure = null; treasure.onBar = true; treasure.inBag = true; }
		},
		treasure: () => ({ ...treasure }),
		gate: opts.gate ?? (async () => true),
		paintPicture: (_el, name) => { painted.push(name); },
	};
	const card = new FakeEl('div');
	buildModsPanel(card as unknown as HTMLElement, deps);
	const box = () => card.children[0];
	const byId = (id: string) => box().find((e) => e.id === id)[0];
	return { card, box, byId, calls, painted, enabled, treasure };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const texts = (rig: Rig) => rig.box().find((e) => e.textContent !== '').map((e) => e.textContent);

describe('the panel DOM', () => {
	it('draws a switch per pack with picture, label, blurb and state, and the closing words', () => {
		const rig = makeRig();
		const sw = rig.byId('mods-switch-probe');
		expect(sw.tag).toBe('button');
		expect(sw.disabled).toBe(false);
		expect(texts(rig)).toEqual(expect.arrayContaining(['Probe', probe.blurb, MODS_TEXT.off, MODS_TEXT.stays]));
		expect(rig.painted).toEqual(['probe_shooter']);
		expect(rig.byId('mods-treasure')).toBeUndefined();
	});

	it('pressing an OFF switch turns the pack on, and the treasure line appears at once', async () => {
		const rig = makeRig();
		rig.byId('mods-switch-probe').fire('click');
		await flush();
		expect(rig.calls).toEqual([['probe', true]]);
		expect(rig.byId('mods-switch-probe').dataset.state).toBe('on');
		expect(texts(rig)).toContain(MODS_TEXT.on);
		expect(rig.byId('mods-treasure').textContent).toBe(TREASURE_TEXT.onBar);
	});

	it('pressing an ON switch turns the pack off, with no gate check', async () => {
		const gate = vi.fn(async () => false);
		const rig = makeRig({ enabled: ['probe'], gate });
		await flush();
		gate.mockClear();
		rig.byId('mods-switch-probe').fire('click');
		await flush();
		expect(rig.calls).toEqual([['probe', false]]);
		expect(gate).not.toHaveBeenCalled();
		expect(rig.byId('mods-switch-probe').dataset.state).toBe('off');
	});

	it('the gate said no at the press: the pack stays off and the switch greys "Not ready yet"', async () => {
		let ok = true;
		const rig = makeRig({ gate: async () => ok });
		await flush(); // the check at open said yes
		ok = false;
		rig.byId('mods-switch-probe').fire('click');
		await flush();
		expect(rig.calls).toEqual([]);
		expect(rig.byId('mods-switch-probe').disabled).toBe(true);
		expect(texts(rig)).toContain(MODS_TEXT.notReady);
	});

	it('the check at open greys an OFF switch before any press, and leaves an ON switch alone', async () => {
		const off = makeRig({ gate: async () => false });
		expect(off.byId('mods-switch-probe').disabled).toBe(false); // until the answer comes
		await flush();
		expect(off.byId('mods-switch-probe').disabled).toBe(true);
		expect(texts(off)).toContain(MODS_TEXT.notReady);
		const on = makeRig({ enabled: ['probe'], gate: async () => false });
		await flush();
		expect(on.byId('mods-switch-probe').disabled).toBe(false);
	});

	it('a pack absent from the build is greyed "Not in this version", cannot be pressed, and its name stays', async () => {
		const rig = makeRig({ enabled: ['ghost'] });
		const sw = rig.byId('mods-switch-ghost');
		expect(sw.disabled).toBe(true);
		expect(texts(rig)).toContain(MODS_TEXT.absent);
		sw.fire('click');
		await flush();
		expect(rig.calls).toEqual([]);
		expect(rig.enabled).toEqual(['ghost']);
		expect(rig.painted).toEqual(['probe_shooter']); // only the real pack has a picture
	});

	it('two quick presses on an OFF switch switch it on once (the check is awaited)', async () => {
		const rig = makeRig();
		const sw = rig.byId('mods-switch-probe');
		sw.fire('click');
		sw.fire('click');
		await flush();
		expect(rig.calls).toEqual([['probe', true]]);
	});

	it('the treasure line follows the live state: bag words when the block is not on the bar', () => {
		const rig = makeRig({ enabled: ['probe'], treasure: { packOn: true, treasure: null, onBar: false, inBag: true, key: 'E' } });
		expect(rig.byId('mods-treasure').textContent).toBe(bagText('E'));
	});

	it('with no pack at all the panel still draws, with no switch and only the closing words', () => {
		const rig = makeRig({ packs: [] });
		expect(rig.box().find((e) => e.tag === 'button')).toEqual([]);
		expect(texts(rig)).toEqual([MODS_TEXT.stays]);
	});
});

// ---- the Craft screen follows the switch --------------------------------------------------------------------------------------

describe('switchPack', () => {
	function env(log: string[]): PackSwitchEnv {
		return {
			setPackEnabled: (n, on) => { log.push(`host:${n}:${on}`); },
			grant: () => { log.push('grant'); return true; },
			refresh: () => { log.push('refresh'); },
		};
	}

	it('on: the host first, then the treasure grant, then the Craft screen', () => {
		const log: string[] = [];
		switchPack(env(log), 'probe', true);
		expect(log).toEqual(['host:probe:true', 'grant', 'refresh']);
	});

	it('off: the host and the Craft screen, and no grant', () => {
		const log: string[] = [];
		switchPack(env(log), 'probe', false);
		expect(log).toEqual(['host:probe:false', 'refresh']);
	});

	it('multiplayer or no treasure glue (grant null): on still switches and refreshes', () => {
		const log: string[] = [];
		switchPack({ ...env(log), grant: null }, 'probe', true);
		expect(log).toEqual(['host:probe:true', 'refresh']);
	});
});

describe('createCraftView with a real Inventory (the Craft screen after a switch)', () => {
	const atlas = {
		pngUrl: 'atlas.png', size: 1024, tileSize: 16,
		tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
	} as unknown as LoadedAtlas;

	function rig() {
		const view = createCraftView(RECIPES, ACTIVE_PACKS);
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, RECIPES);
		const root = container.children[0];
		const apply = (running: string[]) => { const c = view.set(running); inv.setPacks(BLOCKS, c.recipes, c.tabs, c.isPackOn); };
		return {
			view, apply, inv,
			tabs: () => root.find((e) => e.has('craft-tab')).filter((b) => b.style.display !== 'none').map((b) => b.dataset.craftTab),
			tiles: () => root.find((e) => e.has('inventory-tile')).map((t) => t.dataset.block),
		};
	}

	it('pack on: its recipes resolve, its tabs show and its block rows list; the core ones stay', () => {
		const r = rig();
		r.apply(['probe']);
		expect(r.view.recipe('probe_shooter')?.id).toBe('probe_shooter');
		expect(r.view.recipe('probe_research')?.output).toEqual({ kind: 'research', id: 'probe_research' });
		expect(r.view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
		expect(r.tabs()).toEqual(expect.arrayContaining(['pickaxes', 'boom', 'toys', 'probe:research']));
		expect(r.tiles()).toContain('probe_shooter');
	});

	it('pack off again: its recipes no longer resolve, its tabs and rows go, the core ones stay', () => {
		const r = rig();
		r.apply(['probe']);
		r.apply([]);
		expect(r.view.recipe('probe_shooter')).toBeUndefined();
		expect(r.view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
		expect(r.tabs().some((t) => t!.startsWith('probe:'))).toBe(false);
		expect(r.tabs()).toEqual(expect.arrayContaining(['pickaxes', 'boom', 'toys']));
		expect(r.tiles()).not.toContain('probe_shooter');
	});

	it('before any switch the view is the core recipes only (the production shape)', () => {
		const view = createCraftView(RECIPES, ACTIVE_PACKS);
		expect(view.recipe('probe_shooter')).toBeUndefined();
		expect(view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
	});

	it('a name that is not a compiled pack changes nothing', () => {
		const r = rig();
		r.apply(['ghost']);
		expect(r.view.recipe('probe_shooter')).toBeUndefined();
		expect(r.tabs().some((t) => t!.startsWith('probe:'))).toBe(false);
	});
});

describe('paintTile', () => {
	it('paints the rect as a background scaled to the box, and clears it with no rect', () => {
		const el = new FakeEl('div');
		paintTile(el as unknown as HTMLElement, { pngUrl: 'a.png', size: 1024, tileSize: 16 }, { u: 32, v: 48 }, 40);
		expect(el.style).toMatchObject({ backgroundImage: 'url(a.png)', backgroundSize: '2560px 2560px', backgroundPosition: '-80px -120px' });
		paintTile(el as unknown as HTMLElement, { pngUrl: 'a.png', size: 1024, tileSize: 16 }, null, 40);
		expect(el.style.backgroundImage).toBe('');
	});
});
