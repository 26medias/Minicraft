// No-pack parity (see blocks.nopack.test.ts): inventory rows, the Controls and Options rows, key bindings, the F3 text.
import { describe, it, expect } from 'vitest';
import { BLOCKS, GROUP_ORDER } from '../data/blocks.data';
import { ACTIONS, ACTION_LABEL, DEFAULT_KEYBINDINGS, visibleActions } from '../data/keybindings.data';
import { hasFacingBlocks } from '../mods/registry';
import { inventoryRows } from './craft-model';
import { controlRows } from './controls-model';
import { bindingLabel } from './options';
import golden from '../mods/nopack.golden.json';

describe('no-pack parity: inventory and controls', () => {
	it('the 19 inventory rows list the golden block ids in the golden order', () => {
		expect(GROUP_ORDER.length).toBe(19);
		const rows = Object.fromEntries(GROUP_ORDER.map((g) => [g, inventoryRows(BLOCKS, g).map((b) => b.id)]));
		expect(rows).toEqual(golden.inventoryRows);
	});

	it('the Controls screen has the 17 golden rows (no "rotate" while the R key is not asked live)', () => {
		expect(controlRows(DEFAULT_KEYBINDINGS)).toEqual(golden.controlRows);
		expect(controlRows(DEFAULT_KEYBINDINGS).length).toBe(17);
	});

	it('the Options screen lists the 24 golden actions with their labels and keys, and the default bindings are the golden ones', () => {
		// `rotate` (the R key, mod system S5b) is in ACTIONS and the defaults but hidden with no facing block (visibleActions).
		const shown = visibleActions(hasFacingBlocks());
		expect([...shown]).toEqual(golden.actions);
		expect(shown.length).toBe(24);
		expect(ACTIONS.filter((a) => a !== 'rotate')).toEqual(golden.actions);
		expect(shown.map((a) => ({ action: a, label: ACTION_LABEL[a], button: bindingLabel(DEFAULT_KEYBINDINGS[a]) }))).toEqual(golden.optionsActionRows);
		const { rotate, ...others } = DEFAULT_KEYBINDINGS;
		expect(rotate).toBe('KeyR');
		expect(others).toEqual(golden.defaultKeybindings);
	});
});

describe('no-pack parity: the F3 overlay text', () => {
	type FakeEl = { id: string; textContent: string; classList: { add(c: string): void; toggle(c: string, on: boolean): void }; appendChild(c: FakeEl): void };
	const make = (): FakeEl => ({ id: '', textContent: '', classList: { add() {}, toggle() {} }, appendChild() {} });

	async function text(live: Record<string, string | number>): Promise<string[]> {
		const g = globalThis as unknown as { document?: { createElement(tag: string): FakeEl } };
		const had = g.document;
		g.document = { createElement: () => make() };
		try {
			const { PerfOverlay } = await import('./perf-overlay');
			let out = '';
			const container = { appendChild(el: FakeEl) { Object.defineProperty(el, 'textContent', { get: () => out, set: (v: string) => { out = v; }, configurable: true }); } };
			const overlay = new PerfOverlay(container as unknown as HTMLElement);
			overlay.toggle();
			for (let i = 0; i < 10; i++) overlay.tick(100 + i * 100, { t: 100 + i * 100, frameMs: i === 3 ? 60 : 16, tickMs: 4 }, () => live);
			overlay.tick(1100, { t: 1100, frameMs: 16, tickMs: 4 }, () => live);
			return out.split('\n');
		} finally {
			if (had === undefined) delete g.document;
			else g.document = had;
		}
	}

	it('prints the golden lines for full and for empty live stats', async () => {
		// Catches a mod line (tick time, pack name) in the overlay of a world with no pack.
		expect(await text({ calls: 111, triangles: 222222, mounted: 81, data: 169, streamQueue: 3, editQueue: 2, workerInFlight: 1, lastEditMs: 5.5, lastEditWorkMs: 1.5, heapMB: 123, pixelRatio: 2, width: 1920, height: 1080, gpu: 'Test GPU' })).toEqual(golden.perfOverlayText.full);
		expect(await text({})).toEqual(golden.perfOverlayText.empty);
	});
});
