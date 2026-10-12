// Mod system S5b (spec §4): the R key. Pure decisions: which key events turn a block, which code the key maps to, and what
// each screen shows. The root project has the test pack compiled in (hasFacingBlocks() is true); rotate.nopack.test.ts pins the
// no-pack shape.
import { describe, it, expect, vi } from 'vitest';
import { LETTER_ACTIONS, actionForKey, bindingFromEvent, buildKeyToAction, needsRotateHint, rotateKeyAction, shouldHandleKey } from './input-gate';
import { ACTIONS, ACTION_LABEL, DEFAULT_KEYBINDINGS, ROTATE_KEY_LIVE, visibleActions } from '../data/keybindings.data';
import { hasFacingBlocks } from '../mods/registry';
import { BLOCK_BY_NAME } from '../data/blocks.data';

const free = { frozen: false, inventoryOpen: false, pickerOpen: false, hasFacing: true };
const ev = (o: Partial<{ repeat: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
	repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn(), ...o,
});
const SHOOTER = 65000, MINE = 65008, INGREDIENT = 65010;

describe('the rotate action (data)', () => {
	it('is the last action, bound to KeyR by default, labelled, and visible only when its key is live', () => {
		expect(ACTIONS[ACTIONS.length - 1]).toBe('rotate');
		expect(ACTIONS[ACTIONS.length - 2]).toBe('cycleShape');
		expect(ACTIONS.length).toBe(25);
		expect(DEFAULT_KEYBINDINGS.rotate).toBe('KeyR');
		expect(DEFAULT_KEYBINDINGS.cycleShape).toBe('KeyT');
		expect(ACTION_LABEL.rotate).toBe('Turn a Block');
		expect(visibleActions(true)).toEqual(ACTIONS);
		expect(visibleActions(false)).toEqual(ACTIONS.filter((a) => a !== 'rotate'));
		expect(visibleActions(false)).toHaveLength(24);
	});

	it('the game asks for the R key in every build: it turns the placing shape when no block can turn', () => {
		expect(ROTATE_KEY_LIVE).toBe(true);
	});

	it('the root project has the test pack, so a facing block exists here', () => {
		// Catches a root project run without the dev flag: every "with facing" assertion below would test nothing.
		expect(hasFacingBlocks()).toBe(true);
	});
});

describe('rotateKeyAction', () => {
	it('turns a block on a plain R press when a facing block exists', () => {
		expect(rotateKeyAction(ev(), free)).toBe(true);
	});

	it('ignores a held key (e.repeat): one press, one turn', () => {
		expect(rotateKeyAction(ev({ repeat: true }), free)).toBe(false);
	});

	it('ignores the key behind the colour picker, the freeze, the I screen, the pause menu and the map', () => {
		for (const s of [{ pickerOpen: true }, { frozen: true }, { inventoryOpen: true }, { pauseOpen: true }, { mapOpen: true }])
			expect(rotateKeyAction(ev(), { ...free, ...s }), JSON.stringify(s)).toBe(false);
	});

	it('ignores any Ctrl, Meta or Alt combination (Ctrl+R and Cmd+R reload the page)', () => {
		for (const m of ['ctrlKey', 'metaKey', 'altKey'] as const) expect(rotateKeyAction(ev({ [m]: true }), free), m).toBe(false);
	});

	it('is ignored when no facing block is compiled in, even on a clean press', () => {
		expect(rotateKeyAction(ev(), { ...free, hasFacing: false })).toBe(false);
	});

	it('never calls preventDefault, accepted or ignored (Ctrl+R must still reload)', () => {
		for (const o of [{}, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
			const e = ev(o);
			rotateKeyAction(e, free);
			expect(e.preventDefault, JSON.stringify(o)).not.toHaveBeenCalled();
		}
		const e = ev();
		rotateKeyAction(e, { ...free, hasFacing: false });
		expect(e.preventDefault).not.toHaveBeenCalled();
	});
});

describe('shouldHandleKey for rotate', () => {
	it('drops a rotate keydown behind the picker, the freeze, the I screen, the pause menu and the map; keyup always passes', () => {
		for (const s of [{ pickerOpen: true }, { frozen: true }, { inventoryOpen: true }, { pauseOpen: true }, { mapOpen: true }]) {
			expect(shouldHandleKey(true, 'rotate', { ...free, ...s }), JSON.stringify(s)).toBe(false);
			expect(shouldHandleKey(false, 'rotate', { ...free, ...s })).toBe(true);
		}
		expect(shouldHandleKey(true, 'rotate', free)).toBe(true);
	});
});

describe('the key map', () => {
	it('maps KeyR to rotate with a facing block, and leaves KeyR alone without one', () => {
		expect(buildKeyToAction(DEFAULT_KEYBINDINGS, true)['KeyR']).toBe('rotate');
		expect(buildKeyToAction(DEFAULT_KEYBINDINGS, false)['KeyR']).toBeUndefined();
		expect(buildKeyToAction(DEFAULT_KEYBINDINGS)['KeyR']).toBeUndefined();
	});

	it('every other binding is the same with and without the rotate action', () => {
		const { KeyR, ...rest } = buildKeyToAction(DEFAULT_KEYBINDINGS, true);
		expect(KeyR).toBe('rotate');
		expect(rest).toEqual(buildKeyToAction(DEFAULT_KEYBINDINGS, false));
	});

	it('rebinding another action to KeyR works, with or without a facing block (rotate gives way)', () => {
		// Catches the "later action in ACTIONS wins" rule applied to rotate: Ignite on R would die silently.
		for (const facing of [false, true]) {
			const map = buildKeyToAction({ ...DEFAULT_KEYBINDINGS, ignite: 'KeyR' }, facing);
			expect(map['KeyR'], `facing ${facing}`).toBe('ignite');
			expect(map['KeyE']).toBeUndefined();
		}
	});

	it('a player who moves rotate to another key keeps it there', () => {
		expect(buildKeyToAction({ ...DEFAULT_KEYBINDINGS, rotate: 'KeyG' }, true)['KeyG']).toBe('rotate');
		expect(buildKeyToAction({ ...DEFAULT_KEYBINDINGS, rotate: '' }, true)['KeyR']).toBeUndefined();
	});

	it('the existing rule stays: a code bound to two other actions goes to the later one', () => {
		const map = buildKeyToAction({ ...DEFAULT_KEYBINDINGS, toggleFly: DEFAULT_KEYBINDINGS.jump }, true);
		expect(map['Space']).toBe('toggleFly');
	});
});

describe('rotate is a letter action (AZERTY and other layouts)', () => {
	it('is in LETTER_ACTIONS', () => {
		expect(LETTER_ACTIONS.has('rotate')).toBe(true);
	});

	it('follows the letter the key types: Dvorak\'s physical KeyP types r and turns a block, not P', () => {
		const map = buildKeyToAction(DEFAULT_KEYBINDINGS, true);
		expect(actionForKey('KeyP', 'r', map)).toBe('rotate');
		expect(actionForKey('KeyR', 'p', map)).toBe('cyclePickaxe');
		expect(actionForKey('KeyR', 'r', map)).toBe('rotate');
	});

	it('rebinding stores the letter typed', () => {
		expect(bindingFromEvent('rotate', 'KeyP', 'r')).toBe('KeyR');
		expect(bindingFromEvent('rotate', 'Digit2', 'é')).toBe('Digit2');
	});
});

describe('needsRotateHint (the "Press R to turn it." toast)', () => {
	const id = (name: string) => BLOCK_BY_NAME[name].id;
	it('is true for the first block that NEEDS turning, false for every other id and once shown', () => {
		expect(needsRotateHint(SHOOTER, false)).toBe(true);
		expect(needsRotateHint(SHOOTER + 5, false)).toBe(true); // any id of the row
		expect(needsRotateHint(SHOOTER, true)).toBe(false);
		expect(needsRotateHint(MINE, false)).toBe(false); // empty-only: R does nothing
		expect(needsRotateHint(INGREDIENT, false)).toBe(false);
		expect(needsRotateHint(1, false)).toBe(false);
		expect(needsRotateHint(0, false)).toBe(false);
	});

	it('a facing block that aims itself does not show it: the Berry Turret never, the Pebble Shooter does (a pack flag, `needsTurn`)', () => {
		for (const name of ['berry_turret', 'arc_cannon', 'big_berry_turret']) {
			expect(BLOCK_BY_NAME[name]?.variant?.facing, name).not.toBeNull(); // they are facing rows ...
			expect(needsRotateHint(id(name), false), name).toBe(false);          // ... and still show nothing
		}
		expect(needsRotateHint(id('pebble_shooter'), false)).toBe(true);
		expect(needsRotateHint(id('pebble_shooter') + 6, false)).toBe(true);
		expect(needsRotateHint(id('pebble_shooter'), true)).toBe(false);
	});
});

describe('the shape key T (cycleShape)', () => {
	const map = buildKeyToAction({ ...DEFAULT_KEYBINDINGS }, ROTATE_KEY_LIVE);
	const base = { frozen: false, inventoryOpen: false, pickerOpen: false, pauseOpen: false, mapOpen: false };

	it('is blocked behind the colour picker, the I screen, the pause menu, the map and the freeze, like R', () => {
		// Red on: cycleShape missing from the picker rule (T would change the shape behind the colour picker).
		for (const s of [{ pickerOpen: true }, { inventoryOpen: true }, { pauseOpen: true }, { mapOpen: true }, { frozen: true }])
			expect(shouldHandleKey(true, 'cycleShape', { ...base, ...s }), JSON.stringify(s)).toBe(false);
		expect(shouldHandleKey(true, 'cycleShape', base)).toBe(true);
		expect(shouldHandleKey(false, 'cycleShape', { ...base, pickerOpen: true })).toBe(true); // keyup always passes
	});

	it('is a letter action: it follows the letter that is typed, so it works on another keyboard layout', () => {
		// Red on: cycleShape missing from LETTER_ACTIONS (an AZERTY or QWERTZ player would press a key that is not T).
		expect(LETTER_ACTIONS.has('cycleShape')).toBe(true);
		expect(actionForKey('KeyT', 't', map)).toBe('cycleShape');
		expect(actionForKey('KeyY', 't', map)).toBe('cycleShape'); // the physical key elsewhere that types "t"
		expect(actionForKey('KeyT', 'y', map)).toBeUndefined();    // the physical T key that types something else
		expect(bindingFromEvent('cycleShape', 'KeyY', 't')).toBe('KeyT');
	});
});
