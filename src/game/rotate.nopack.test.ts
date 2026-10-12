// No-pack parity for the R key (mod system S5b, spec §4), after the placing shapes (the T and R keys): the R key's job with no facing block
// is to turn the placing shape, so the game asks for it live in every build (ROTATE_KEY_LIVE). What stays true here, with the argument
// `hasFacingBlocks()` (false): the key functions still hide `rotate`, every other binding equals the golden values, and a player can
// still bind another action to R. The Options screen of the game lists the rotate row. Runs in the nopack project (flag false).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { hasFacingBlocks } from '../mods/registry';
import { actionForKey, buildKeyToAction, rotateKeyAction } from './input-gate';
import { ACTIONS, ACTION_LABEL, DEFAULT_KEYBINDINGS, ROTATE_KEY_LIVE, visibleActions } from '../data/keybindings.data';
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
		expect(ACTIONS).toHaveLength(25);
		expect(bindingsWithoutRotate).toEqual(golden.defaultKeybindings);
		expect(ACTIONS.filter((a) => a !== 'rotate')).toEqual(golden.actions);
	});

	it('the controls screen shows the 17 golden rows while the R key is not live (no "rotate" row)', () => {
		const rows = controlRows(DEFAULT_KEYBINDINGS, undefined, hasFacingBlocks());
		expect(rows).toEqual(golden.controlRows);
		expect(rows).toHaveLength(17);
		// The game asks with ROTATE_KEY_LIVE: the one extra row is the R row, which turns the block or the shape.
		const live = controlRows(DEFAULT_KEYBINDINGS, undefined, ROTATE_KEY_LIVE);
		expect(live.filter((r) => r.does !== 'Turn a block or the shape')).toEqual(golden.controlRows);
		expect(live).toHaveLength(18);
	});

	it('the Options screen renders the 24 golden rows, then the rotate row (R is live with no pack: it turns the shape)', () => {
		expect(visibleActions(hasFacingBlocks())).toEqual(golden.actions);
		expect(visibleActions(hasFacingBlocks()).map((a) => ({ action: a, label: ACTION_LABEL[a], button: DEFAULT_KEYBINDINGS[a] }))).toEqual(golden.optionsActionRows);
		const rows = renderOptionsRows();
		expect(rows.slice(0, 24)).toEqual(golden.optionsActionRows.map((r) => ({ label: r.label, button: r.button })));
		expect(rows[24]).toEqual({ label: ACTION_LABEL.rotate, button: 'KeyR' });
		expect(rows).toHaveLength(25);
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
