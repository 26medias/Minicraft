// Mod system S6.4 (spec §7.2 HUD): one line and one bar per mod, stacked by mod name; the DOM is written only when a value changed.
import { describe, it, expect, afterEach } from 'vitest';
import { ModHud, barPercent, hudColor } from './mod-hud';
import { FakeEl } from './fake-dom.test-utils';

/** A FakeEl that counts its writes. */
const writes = { n: 0, width: 0, style: 0 };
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
			raw.style = new Proxy({} as Record<string, string>, { set(t, p, v) { if (p === 'width') { bars.set(raw, v as string); writes.width++; } if (p === 'cssText' || p === 'background' || p === 'color') writes.style++; t[p as string] = v; return true; } });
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

// Mod API v2 (spec B §4): rows keyed by mod and row name, with colour and `big`. setLine(mod, text) and setBar(mod, f) are the `main` row.
describe('ModHud rows (Mod API v2)', () => {
	const rowsOf = (root: FakeEl) => root.find((e) => e.has('mod-hud-row'));
	const hostIds = (root: FakeEl) => root.children.map((c) => c.id);

	it('a mod has several rows, each with its own line and bar, in the order the mod made them (catches rows overwriting each other)', () => {
		const { hud, root, text } = make();
		hud.setLine('siege', 'Wave 3: 7 left', { row: 'wave' });
		hud.setLine('siege', 'Your treasure is under attack!', { row: 'attack' });
		hud.setBar('siege', 0.5, { row: 'attack' });
		hud.setBar('siege', 0.25, { row: 'wave' });
		expect(rowsOf(root)).toHaveLength(2);
		expect(text()).toEqual(['Wave 3: 7 left', 'Your treasure is under attack!']);
		hud.setLine('siege', null, { row: 'wave' });
		expect(text()).toEqual(['', 'Your treasure is under attack!']);
		expect(rowsOf(root)).toHaveLength(2); // the wave bar still holds its row
		hud.setBar('siege', null, { row: 'wave' });
		expect(rowsOf(root)).toHaveLength(1);
	});

	it('rows of different mods are ordered by mod name, then by creation order', () => {
		const { hud, text } = make();
		hud.setLine('zoo', 'z-late', { row: 'b' });
		hud.setLine('ant', 'a-2', { row: 'x' });
		hud.setLine('zoo', 'z-first', { row: 'a' }); // made after z-late
		hud.setLine('ant', 'a-1', { row: 'a' });
		expect(text()).toEqual(['a-2', 'a-1', 'z-late', 'z-first']);
	});

	it('the options-free calls are the `main` row: setLine(mod, t) and setLine(mod, t, { row: "main" }) are one row', () => {
		const { hud, root, text } = make();
		hud.setLine('ant', 'one');
		hud.setLine('ant', 'two', { row: 'main' });
		hud.setBar('ant', 0.4);
		hud.setBar('ant', 0.6, { row: 'main' });
		expect(rowsOf(root)).toHaveLength(1);
		expect(text()).toEqual(['two']);
	});

	it('the colour is applied to the line and to the bar fill, and an unusable colour reads as the default', () => {
		const { hud, root } = make();
		hud.setLine('ant', 'Red', { row: 'a', color: '#ff0000' });
		hud.setBar('ant', 0.5, { row: 'a', color: '#00ff00' });
		const line = root.find((e) => e.has('mod-hud-line'))[0];
		const fill = root.find((e) => e.has('mod-hud-fill'))[0];
		expect(line.style.cssText).toContain('color:#ff0000');
		expect(fill.style.background).toBe('#00ff00');
		hud.setLine('ant', 'Red', { row: 'a', color: 'red; background:url(x)' });
		hud.setBar('ant', 0.5, { row: 'a', color: 'blue' });
		expect(line.style.cssText).toContain('color:#ffffff');
		expect(line.style.cssText).not.toContain('url');
		expect(fill.style.background).toBe('#f5c542');
	});

	it('hudColor accepts only #rrggbb', () => {
		expect(hudColor('#aBc012')).toBe('#aBc012');
		for (const bad of ['#abc', 'red', '#12345g', '#1234567', '', undefined]) expect(hudColor(bad as string | undefined)).toBeNull();
	});

	it('a big line goes to a separate centre-top host with large text, and back to the stack when big is cleared (catches `big` ignored)', () => {
		const { hud, root } = make();
		hud.setLine('siege', 'A wave is coming!', { row: 'wave', big: true, color: '#ff4040' });
		expect(hostIds(root)).toEqual(['mod-hud-big']);
		const big = root.children[0];
		expect(big.find((e) => e.has('mod-hud-line'))[0].style.cssText).toContain('font:800 44px');
		hud.setLine('siege', 'Wave 1: 3 left', { row: 'wave', color: '#ff4040' });
		expect(hostIds(root).sort()).toEqual(['mod-hud', 'mod-hud-big']);
		const stack = root.children.find((c) => c.id === 'mod-hud')!;
		expect(stack.find((e) => e.has('mod-hud-line'))[0].textContent).toBe('Wave 1: 3 left');
		expect(stack.find((e) => e.has('mod-hud-line'))[0].style.cssText).not.toContain('font:800 44px');
		expect(root.children.find((c) => c.id === 'mod-hud-big')!.children).toHaveLength(0);
	});

	it('writes the DOM only when text, percent, colour or size changed (setting the same row every tick costs nothing)', () => {
		const { hud } = make();
		hud.setLine('ant', 'Wave 1', { row: 'w', color: '#ff0000' });
		hud.setBar('ant', 0.401, { row: 'w', color: '#ff0000' });
		const before = writes.n, widthBefore = writes.width, styleBefore = writes.style;
		for (let i = 0; i < 100; i++) { hud.setLine('ant', 'Wave 1', { row: 'w', color: '#ff0000' }); hud.setBar('ant', 0.404, { row: 'w', color: '#ff0000' }); }
		expect(writes.n).toBe(before);
		expect(writes.width).toBe(widthBefore);
		expect(writes.style).toBe(styleBefore);
		hud.setLine('ant', 'Wave 1', { row: 'w', color: '#00ff00' });
		hud.setBar('ant', 0.404, { row: 'w', color: '#00ff00' });
		expect(writes.style).toBe(styleBefore + 2); // a colour change is written once per line and bar
	});

	it('clearMod removes every row of that mod and only that mod, including big rows, and leaves no host content behind', () => {
		const { hud, root, text } = make();
		hud.setLine('siege', 'Wave', { row: 'wave' });
		hud.setBar('siege', 0.5, { row: 'attack' });
		hud.setLine('siege', 'Big', { row: 'big', big: true });
		hud.setLine('other', 'Keep me');
		hud.clearMod('siege');
		expect(text()).toEqual(['Keep me']);
		expect(rowsOf(root)).toHaveLength(1);
		expect(root.find((e) => e.id === 'mod-hud-big').flatMap((e) => e.children)).toHaveLength(0);
		hud.clearMod('siege'); // again: a no-op
		hud.clearMod('nobody');
		expect(text()).toEqual(['Keep me']);
		hud.setLine('siege', 'Back', { row: 'wave' }); // a cleared row can be made again
		expect(text().sort()).toEqual(['Back', 'Keep me']);
	});
});
