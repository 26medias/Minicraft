// Mod system S6.2 (spec §7.4): the F3 overlay shows the mods' tick time, and only when a pack is active. With no pack the text is the
// golden text (rows.nopack.test.ts pins that in the nopack project; this pins it in the root project too, next to the mod line).
import { describe, it, expect } from 'vitest';
import { PerfOverlay } from './perf-overlay';
import golden from '../mods/nopack.golden.json';

type FakeEl = { id: string; textContent: string; classList: { add(c: string): void; toggle(c: string, on: boolean): void }; appendChild(c: FakeEl): void };

function paint(live: Record<string, string | number>): string[] {
	const g = globalThis as unknown as { document?: { createElement(tag: string): FakeEl } };
	const had = g.document;
	g.document = { createElement: () => ({ id: '', textContent: '', classList: { add() {}, toggle() {} }, appendChild() {} }) };
	try {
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

const FULL = { calls: 111, triangles: 222222, mounted: 81, data: 169, streamQueue: 3, editQueue: 2, workerInFlight: 1, lastEditMs: 5.5, lastEditWorkMs: 1.5, heapMB: 123, pixelRatio: 2, width: 1920, height: 1080, gpu: 'Test GPU' };

describe('F3 overlay: the mods line', () => {
	it('is absent when no pack is active: the lines equal the golden text', () => {
		expect(paint(FULL)).toEqual(golden.perfOverlayText.full);
		expect(paint({})).toEqual(golden.perfOverlayText.empty);
	});

	it('shows the pack names and the last tick time when a pack is active, after the golden lines', () => {
		const lines = paint({ ...FULL, modTickMs: 1.234, modPacks: 'siege' });
		expect(lines.slice(0, golden.perfOverlayText.full.length)).toEqual(golden.perfOverlayText.full);
		expect(lines[lines.length - 1]).toBe('mods siege  tick 1.23 ms');
		expect(lines).toHaveLength(golden.perfOverlayText.full.length + 1);
	});
});
