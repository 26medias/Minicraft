// Siege spec B §4/§9: pack markers on the M map (a square, a label, a colour), and the 5th draw() parameter.
import { afterEach, describe, expect, it } from 'vitest';
import type { ModMarker } from '../mods/types';
import { FakeEl } from './fake-dom.test-utils';
import { drawModMarker, layoutModMarkers, modMarkerColor, modMarkerLabel, MOD_MARKER_LABEL_MAX, WorldMap } from './world-map';
import { WorldMapImage, type MapView } from './world-map-model';

const view: MapView = { cx: 100, cz: 100, scale: 2 }; // on a 200 x 200 screen: x and z 0 .. 200
const measure = (t: string) => t.length * 7;
const mk = (over: Partial<ModMarker> = {}): ModMarker => ({ x: 100, z: 100, label: 'Gate', color: '#8844cc', ...over });

describe('modMarkerLabel / modMarkerColor', () => {
	it('cuts a label at 24 characters and leaves a shorter one alone (catches 25, or a cut at 23)', () => {
		expect(MOD_MARKER_LABEL_MAX).toBe(24);
		expect(modMarkerLabel('a'.repeat(24))).toBe('a'.repeat(24));
		expect(modMarkerLabel('a'.repeat(25))).toBe('a'.repeat(24));
		expect(modMarkerLabel('Gate')).toBe('Gate');
	});

	it('accepts #rrggbb and falls back to white for anything else', () => {
		expect(modMarkerColor('#8844cc')).toBe('#8844cc');
		for (const bad of ['', 'purple', '#84c', '#8844cc;x']) expect(modMarkerColor(bad)).toBe('#ffffff');
	});
});

describe('layoutModMarkers', () => {
	it('places a marker at its world position on screen, keeps its colour and cut label (catches a wrong axis or a lost colour)', () => {
		const [d] = layoutModMarkers(view, 200, 200, [mk({ x: 110, z: 90, label: 'b'.repeat(30) })], measure);
		expect(d.x).toBe(120); // 100 + (110 - 100) * 2
		expect(d.y).toBe(80); // 100 + (90 - 100) * 2
		expect(d.color).toBe('#8844cc');
		expect(d.label).toBe('b'.repeat(24));
		expect(d.pill!.w).toBeCloseTo(24 * 7 + 10, 6);
		expect(d.pill!.y).toBeGreaterThan(d.y); // the label sits below the square
	});

	it('leaves out a marker that is off screen', () => {
		const out = layoutModMarkers(view, 200, 200, [mk({ x: 400, z: 100 }), mk({ x: 100, z: -300 }), mk({ x: 100, z: 100 })], measure);
		expect(out).toHaveLength(1);
	});

	it('a label that would overlap one already placed is skipped but its square stays; a later label that fits is kept (catches no overlap check, and one that blocks the rest)', () => {
		const out = layoutModMarkers(view, 200, 200, [
			mk({ x: 100, z: 100, label: 'Gate' }),
			mk({ x: 101, z: 100, label: 'Treasure' }), // 2 px to the right: its pill overlaps the first
			mk({ x: 130, z: 100, label: 'Far' }),
		], measure);
		expect(out).toHaveLength(3);
		expect(out[0].pill).not.toBeNull();
		expect(out[1].pill).toBeNull();
		expect(out[1].label).toBe('Treasure');
		expect(out[2].pill).not.toBeNull();
	});

	it('an empty label has no pill', () => {
		const [d] = layoutModMarkers(view, 200, 200, [mk({ label: '' })], measure);
		expect(d.pill).toBeNull();
	});
});

/** A canvas context that records its calls. */
function recordingCtx() {
	const calls: [string, ...unknown[]][] = [];
	const state: Record<string, unknown> = {};
	const ctx = new Proxy({}, {
		get(_t, p: string) {
			if (p === 'measureText') return (t: string) => ({ width: measure(t) });
			if (p in state) return state[p];
			return (...a: unknown[]) => { calls.push([p, ...a]); };
		},
		set(_t, p: string, v) { state[p] = v; calls.push([`set ${p}`, v]); return true; },
	}) as unknown as CanvasRenderingContext2D;
	return { ctx, calls };
}

describe('drawModMarker', () => {
	it('draws a dark rim, the colour square and the label text (catches a marker with no colour or no label)', () => {
		const { ctx, calls } = recordingCtx();
		const [d] = layoutModMarkers(view, 200, 200, [mk({ color: '#ffd700', label: 'Treasure' })], measure);
		drawModMarker(ctx, d);
		const fills = calls.filter((c) => c[0] === 'set fillStyle').map((c) => c[1]);
		expect(fills).toContain('#ffd700');
		expect(fills[0]).toBe('rgba(0, 0, 0, 0.85)'); // the rim first, under the square
		expect(calls.filter((c) => c[0] === 'fillRect').length).toBe(3); // rim, square, pill
		expect(calls.find((c) => c[0] === 'fillText')![1]).toBe('Treasure');
		const colourIdx = calls.findIndex((c) => c[0] === 'set fillStyle' && c[1] === '#ffd700');
		expect(calls[colourIdx + 1][0]).toBe('fillRect');
		expect(calls[colourIdx + 1].slice(1, 3)).toEqual([d.x - 7, d.y - 7]);
		expect(calls[calls.length - 1][0]).toBe('restore');
	});

	it('draws no label text when the pill was skipped', () => {
		const { ctx, calls } = recordingCtx();
		drawModMarker(ctx, { x: 10, y: 10, color: '#ff0000', label: 'Gone', pill: null });
		expect(calls.some((c) => c[0] === 'fillText')).toBe(false);
		expect(calls.filter((c) => c[0] === 'fillRect')).toHaveLength(2);
	});
});

// WorldMap.draw with the fake DOM: the 5th parameter has a default, and a marker reaches the canvas.
describe('WorldMap.draw', () => {
	const g = globalThis as unknown as Record<string, unknown>;
	const saved = { document: g.document, window: g.window, ImageData: g.ImageData };
	afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete g[k]; else g[k] = v; } });

	function build() {
		const { ctx, calls } = recordingCtx();
		g.document = { createElement: (tag: string) => { const e = new FakeEl(tag) as FakeEl & Record<string, unknown>; e.getContext = () => ctx; e.clientWidth = 400; e.clientHeight = 300; e.width = 0; e.height = 0; return e; } };
		g.window = { addEventListener() {}, innerWidth: 400, innerHeight: 300, devicePixelRatio: 1 };
		g.ImageData = class { constructor(public data: unknown, public w: number, public h: number) {} };
		const map = new WorldMap(new FakeEl('div') as unknown as HTMLElement, new WorldMapImage(new Uint8Array(65536)), 'World');
		map.open({ x: 100, z: 100, yaw: 0 });
		calls.length = 0;
		return { map, calls };
	}
	const me = { x: 100, z: 100, yaw: 0 };

	it('draws with four arguments exactly as before (the fifth defaults to none)', () => {
		const { map, calls } = build();
		map.draw(me, [], [], []);
		map.draw(me, []);
		expect(calls.filter((c) => c[0] === 'fillText' && c[1] === 'Gate')).toHaveLength(0);
	});

	it('draws a pack marker passed as the fifth argument, under the player (catches the argument ignored)', () => {
		const { map, calls } = build();
		map.draw(me, [], [], [], [mk({ label: 'Gate', color: '#8844cc' })]);
		expect(calls.filter((c) => c[0] === 'fillText' && c[1] === 'Gate')).toHaveLength(1);
		expect(calls.some((c) => c[0] === 'set fillStyle' && c[1] === '#8844cc')).toBe(true);
		const markerAt = calls.findIndex((c) => c[0] === 'fillText' && c[1] === 'Gate');
		const meAt = calls.findIndex((c) => c[0] === 'rotate'); // drawMe rotates to the heading
		expect(markerAt).toBeGreaterThan(-1);
		expect(meAt).toBeGreaterThan(markerAt);
	});
});
