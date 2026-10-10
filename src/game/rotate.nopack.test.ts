// No-pack parity for the R key (mod system S5b, spec §4): with no facing block compiled in, a world plays and looks as today.
// The R key is ignored, its controls row and Options row are hidden, every other binding equals the golden values, and a player
// can still bind another action to R. Runs in the nopack project (flag false).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { hasFacingBlocks } from '../mods/registry';
import { actionForKey, buildKeyToAction, rotateKeyAction } from './input-gate';
import { ACTIONS, ACTION_LABEL, DEFAULT_KEYBINDINGS, visibleActions } from '../data/keybindings.data';
import { controlRows } from '../ui/controls-model';
import { renderOptionsRows } from '../ui/options.test-utils';
import { loadOptions } from '../persistence/options';
import golden from '../mods/nopack.golden.json';

afterEach(() => vi.unstubAllGlobals());

const { rotate, ...bindingsWithoutRotate } = DEFAULT_KEYBINDINGS;
const clean = { repeat: false, ctrlKey: false, metaKey: false, altKey: false };
const free = { frozen: false, inventoryOpen: false, pickerOpen: false };

describe('no-pack parity: the R key', () => {
	it('no facing block is compiled in (the premise of every test here)', () => {
		expect(hasFacingBlocks()).toBe(false);
	});

	it('rotate exists in the type, ACTIONS and the defaults, but not one other binding changed', () => {
		expect(rotate).toBe('KeyR');
		expect(ACTIONS).toHaveLength(24);
		expect(bindingsWithoutRotate).toEqual(golden.defaultKeybindings);
		expect(ACTIONS.filter((a) => a !== 'rotate')).toEqual(golden.actions);
	});

	it('the controls screen shows the 16 golden rows (no "rotate")', () => {
		const rows = controlRows(DEFAULT_KEYBINDINGS, undefined, hasFacingBlocks());
		expect(rows).toEqual(golden.controlRows);
		expect(rows).toHaveLength(16);
	});

	it('the Options screen renders the 23 golden rows and no rotate row', () => {
		expect(visibleActions(hasFacingBlocks())).toEqual(golden.actions);
		expect(visibleActions(hasFacingBlocks()).map((a) => ({ action: a, label: ACTION_LABEL[a], button: DEFAULT_KEYBINDINGS[a] }))).toEqual(golden.optionsActionRows);
		const rows = renderOptionsRows();
		expect(rows).toEqual(golden.optionsActionRows.map((r) => ({ label: r.label, button: r.button })));
		expect(rows).toHaveLength(23);
	});

	it('the key map has no KeyR, and the R key is ignored', () => {
		const map = buildKeyToAction(DEFAULT_KEYBINDINGS, hasFacingBlocks());
		expect(map['KeyR']).toBeUndefined();
		expect(actionForKey('KeyR', 'r', map)).toBeUndefined();
		expect(rotateKeyAction(clean, { ...free, hasFacing: hasFacingBlocks() })).toBe(false);
		// every other code maps as the golden default bindings say
		const expected: Record<string, string> = {};
		for (const a of golden.actions) expected[(golden.defaultKeybindings as Record<string, string>)[a]] = a;
		expect(map).toEqual(expected);
	});

	it('rebinding another action to KeyR works without error: it gets the key', () => {
		const bindings = { ...DEFAULT_KEYBINDINGS, ignite: 'KeyR' };
		const map = buildKeyToAction(bindings, hasFacingBlocks());
		expect(map['KeyR']).toBe('ignite');
		expect(actionForKey('KeyR', 'r', map)).toBe('ignite');
		expect(controlRows(bindings, undefined, hasFacingBlocks()).find((r) => r.does === 'Light TNT')!.keys).toBe('R');
	});

	it('a saved binding already on KeyR is kept (rotate loads unbound)', () => {
		const old = { ...bindingsWithoutRotate, cyclePickaxe: 'KeyR' };
		vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ keybindings: old }), setItem: () => {} });
		const o = loadOptions();
		expect(o.keybindings.cyclePickaxe).toBe('KeyR');
		expect(o.keybindings.rotate).toBe('');
		expect(buildKeyToAction(o.keybindings, hasFacingBlocks())['KeyR']).toBe('cyclePickaxe');
	});
});
