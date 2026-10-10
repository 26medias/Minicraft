// Mod system S6.4 (spec §7.2 HUD): one line and one bar per mod, stacked by mod name; the DOM is written only when a value changed.
import { describe, it, expect, afterEach } from 'vitest';
import { ModHud, barPercent } from './mod-hud';
import { FakeEl } from './fake-dom.test-utils';

/** A FakeEl that counts its writes. */
const writes = { n: 0, width: 0 };
function counting(raw: FakeEl): FakeEl {
	return new Proxy(raw, {
		set(target, prop, value) {
			if (prop === 'textContent' || prop === 'title') writes.n++;
			(target as unknown as Record<string | symbol, unknown>)[prop] = value;
			return true;
		},
		get(target, prop) {
			const v = (target as unknown as Record<string | symbol, unknown>)[prop];
			return typeof v === 'function' ? v.bind(target) : v;
		},
	});
}

const g = globalThis as unknown as { document?: unknown };
const had = g.document;
afterEach(() => { g.document = had; });

function make() {
	const bars = new Map<unknown, string>();
	g.document = {
		createElement: (tag: string) => {
			const raw = new FakeEl(tag);
			raw.style = new Proxy({} as Record<string, string>, { set(t, p, v) { if (p === 'width') { bars.set(raw, v as string); writes.width++; } t[p as string] = v; return true; } });
			return counting(raw);
		},
	};
	const root = new FakeEl('div');
	const hud = new ModHud(root as unknown as HTMLElement);
	const text = () => root.find((e) => e.has('mod-hud-line')).map((e) => e.textContent);
	const fills = () => root.find((e) => e.has('mod-hud-fill')).map((e) => bars.get(e)).filter((w) => w !== undefined);
	return { hud, root, text, fills };
}

describe('barPercent', () => {
	it('is the fraction in whole percent, clamped', () => {
		expect(barPercent(0)).toBe(0);
		expect(barPercent(0.456)).toBe(46);
		expect(barPercent(1)).toBe(100);
		expect(barPercent(7)).toBe(100);
		expect(barPercent(-1)).toBe(0);
		expect(barPercent(NaN)).toBe(0);
	});
});

describe('ModHud', () => {
	it('shows a line and a bar per mod, stacked by mod name', () => {
		const { hud, text, fills } = make();
		hud.setLine('zoo', 'Zoo line');
		hud.setLine('ant', 'Ant line');
		hud.setBar('ant', 0.5);
		expect(text()).toEqual(['Ant line', 'Zoo line']);
		expect(fills()).toEqual(['50%']);
	});

	it('removes a mod\'s row when both its line and its bar are cleared', () => {
		const { hud, root, text } = make();
		hud.setLine('ant', 'Ant line');
		hud.setBar('ant', 0.5);
		hud.setLine('ant', null);
		expect(root.find((e) => e.has('mod-hud-row'))).toHaveLength(1); // the bar still holds the row
		hud.setBar('ant', null);
		expect(root.find((e) => e.has('mod-hud-row'))).toHaveLength(0);
		expect(text()).toEqual([]);
	});

	it('writes the DOM only when the text or the whole percent changed', () => {
		const { hud } = make();
		hud.setLine('ant', 'Wave 1');
		hud.setBar('ant', 0.401);
		const before = writes.n;
		for (let i = 0; i < 100; i++) { hud.setLine('ant', 'Wave 1'); hud.setBar('ant', 0.404); }
		expect(writes.n).toBe(before);
		hud.setLine('ant', 'Wave 2');
		expect(writes.n).toBe(before + 1);
	});

	it('writes the bar width only when the whole percent changed', () => {
		const { hud } = make();
		hud.setBar('ant', 0.401);
		const before = writes.width;
		for (let i = 0; i < 100; i++) hud.setBar('ant', 0.404); // 40 %, 40 %, ...
		expect(writes.width).toBe(before);
		hud.setBar('ant', 0.5);
		expect(writes.width).toBe(before + 1);
	});

	it('a bar only change updates the width once', () => {
		const { hud, fills } = make();
		hud.setBar('ant', 0.25);
		hud.setBar('ant', 0.25);
		expect(fills()).toEqual(['25%']);
		hud.setBar('ant', 0.75);
		expect(fills()).toEqual(['75%']);
	});
});

describe('ModHud: the host element is created lazily (final review, item 7)', () => {
	const hostsIn = (root: FakeEl) => root.find((e) => e.id === 'mod-hud');

	it('adds no #mod-hud node until the first line or bar is written', () => {
		const { hud, root } = make();
		expect(hostsIn(root)).toHaveLength(0);
		hud.setLine('ant', null); // a pack being stopped clears its line and bar: still nothing to show
		hud.setBar('ant', null);
		expect(hostsIn(root)).toHaveLength(0);
		expect(root.children).toHaveLength(0);
		hud.setLine('ant', 'Wave 1');
		expect(hostsIn(root)).toHaveLength(1);
	});

	it('a first bar creates it too, and there is only ever one', () => {
		const { hud, root } = make();
		hud.setBar('ant', 0.5);
		hud.setLine('zoo', 'Zoo');
		hud.setLine('ant', 'Ant');
		expect(hostsIn(root)).toHaveLength(1);
		expect(root.children).toHaveLength(1);
	});
});
