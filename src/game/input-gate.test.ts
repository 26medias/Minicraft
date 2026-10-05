import { describe, it, expect } from 'vitest';
import { shouldHandleKey, buildKeyToAction, sneakKeyChange, actionForKey, bindingFromEvent } from './input-gate';
import { DEFAULT_KEYBINDINGS } from '../data/keybindings.data';

const free = { frozen: false, inventoryOpen: false, pickerOpen: false };

describe('shouldHandleKey', () => {
	it('processes every keyup in every state so held keys never stick', () => {
		for (const state of [free, { ...free, frozen: true }, { ...free, inventoryOpen: true }, { ...free, pickerOpen: true }])
			for (const a of ['forward', 'jump', 'inventory', 'slot3', 'ignite'] as const)
				expect(shouldHandleKey(false, a, state)).toBe(true);
	});
	it('drops every keydown while frozen', () => {
		for (const a of ['forward', 'inventory', 'slot1', 'toggleFly'] as const)
			expect(shouldHandleKey(true, a, { ...free, frozen: true })).toBe(false);
	});
	it('allows only inventory and slot keys while the inventory is open', () => {
		const s = { ...free, inventoryOpen: true };
		expect(shouldHandleKey(true, 'inventory', s)).toBe(true);
		expect(shouldHandleKey(true, 'slot7', s)).toBe(true);
		for (const a of ['forward', 'jump', 'ignite', 'toggleFly', 'pickLightColor'] as const)
			expect(shouldHandleKey(true, a, s)).toBe(false);
	});
	it('ignores the inventory key while the colour picker is open, nothing else', () => {
		const s = { ...free, pickerOpen: true };
		expect(shouldHandleKey(true, 'inventory', s)).toBe(false);
		expect(shouldHandleKey(true, 'forward', s)).toBe(true);
	});
	it('handles everything when free', () => {
		for (const a of ['forward', 'inventory', 'slot1', 'ignite'] as const) expect(shouldHandleKey(true, a, free)).toBe(true);
	});
	it('drops cyclePickaxe while the colour picker, the I screen or the freeze is open (catches a P that switches pickaxes behind a modal; the picker case is the one today\'s gate lets through)', () => {
		for (const s of [{ ...free, pickerOpen: true }, { ...free, inventoryOpen: true }, { ...free, frozen: true }])
			expect(shouldHandleKey(true, 'cyclePickaxe', s)).toBe(false);
		expect(shouldHandleKey(true, 'cyclePickaxe', free)).toBe(true);
		expect(shouldHandleKey(false, 'cyclePickaxe', { ...free, pickerOpen: true })).toBe(true);
	});
	it('drops every keydown under the pause menu, keeps every keyup (pause menu spec §3.2)', () => {
		const s = { ...free, pauseOpen: true };
		for (const a of ['forward', 'jump', 'inventory', 'slot3', 'toggleFly', 'ignite', 'pickLightColor', 'cyclePickaxe'] as const) {
			expect(shouldHandleKey(true, a, s)).toBe(false);
			expect(shouldHandleKey(false, a, s)).toBe(true);
		}
	});
});

describe('buildKeyToAction', () => {
	it('skips the unbound value \'\' (catches main.ts\'s old loop, which maps \'\' to the action, so any key whose e.code is \'\' would cycle the pickaxe)', () => {
		const map = buildKeyToAction({ ...DEFAULT_KEYBINDINGS, cyclePickaxe: '' });
		expect('' in map).toBe(false);
		expect(Object.values(map)).not.toContain('cyclePickaxe');
		expect(map['KeyP']).toBeUndefined();
		expect(map['KeyI']).toBe('inventory');
	});
});

describe('sneakKeyChange (toys spec §4: Shift is the sneak key)', () => {
	it('either Shift key sets sneak on keydown and clears it on keyup; no other key touches it', () => {
		// Catches only ShiftLeft wired (a right-handed Shift would do nothing), and e.key 'Shift' or KeyS used as the code.
		for (const code of ['ShiftLeft', 'ShiftRight']) {
			expect(sneakKeyChange(code, true, free)).toBe(true);
			expect(sneakKeyChange(code, false, free)).toBe(false);
		}
		for (const code of ['Shift', 'KeyS', 'ControlLeft', 'Space', '']) {
			expect(sneakKeyChange(code, true, free)).toBeNull();
			expect(sneakKeyChange(code, false, free)).toBeNull();
		}
	});

	it('a keydown behind the freeze or the I screen is dropped; a keyup always clears sneak', () => {
		// Catches an ungated keydown (Shift pressed in the I screen would stop his next bounce), and a gated
		// keyup (Shift released while frozen would leave sneak stuck on: no pad would ever work again).
		for (const s of [{ ...free, frozen: true }, { ...free, inventoryOpen: true }]) {
			expect(sneakKeyChange('ShiftLeft', true, s)).toBeNull();
			expect(sneakKeyChange('ShiftLeft', false, s)).toBe(false);
		}
		expect(sneakKeyChange('ShiftRight', true, { ...free, pickerOpen: true })).toBe(true); // movement keys work behind the picker too
	});
});

describe('sneakKeyChange under the pause menu', () => {
	it('ignores a Shift press under the pause menu, still clears on release', () => {
		expect(sneakKeyChange('ShiftLeft', true, { ...free, pauseOpen: true })).toBe(null);
		expect(sneakKeyChange('ShiftLeft', false, { ...free, pauseOpen: true })).toBe(false);
	});
});

describe('the map (docs/map.md)', () => {
	const base = { frozen: false, inventoryOpen: false, pickerOpen: false, pauseOpen: false };
	it('while open, only M (which closes it) gets through', () => {
		const s = { ...base, mapOpen: true };
		expect(shouldHandleKey(true, 'toggleMap', s)).toBe(true);
		for (const a of ['forward', 'jump', 'inventory', 'toggleVoice', 'slot1', 'ignite'] as const) expect(shouldHandleKey(true, a, s)).toBe(false);
		expect(shouldHandleKey(false, 'forward', s)).toBe(true); // keyup still clears held keys
		expect(sneakKeyChange('ShiftLeft', true, s)).toBeNull();
	});
	it('cannot open behind the I screen, the colour picker or the pause menu', () => {
		expect(shouldHandleKey(true, 'toggleMap', { ...base, inventoryOpen: true })).toBe(false);
		expect(shouldHandleKey(true, 'toggleMap', { ...base, pickerOpen: true })).toBe(false);
		expect(shouldHandleKey(true, 'toggleMap', { ...base, pauseOpen: true })).toBe(false);
		expect(shouldHandleKey(true, 'toggleMap', base)).toBe(true);
	});
});

describe('actionForKey: letter actions follow the letter, movement stays physical', () => {
	const map = buildKeyToAction({ ...DEFAULT_KEYBINDINGS });
	it('QWERTY: every key does what it says', () => {
		expect(actionForKey('KeyM', 'm', map)).toBe('toggleMap');
		expect(actionForKey('KeyI', 'i', map)).toBe('inventory');
		expect(actionForKey('KeyW', 'w', map)).toBe('forward');
		expect(actionForKey('KeyM', 'M', map)).toBe('toggleMap'); // Shift held
	});
	it('AZERTY: the key labelled M (QWERTY ;) opens the map; the key at QWERTY M (,) does not', () => {
		expect(actionForKey('Semicolon', 'm', map)).toBe('toggleMap');
		expect(actionForKey('KeyM', ',', map)).toBeUndefined();
		// Movement is physical: the key labelled Z (QWERTY W) walks forward, A (QWERTY Q) does nothing.
		expect(actionForKey('KeyW', 'z', map)).toBe('forward');
		expect(actionForKey('KeyQ', 'a', map)).toBeUndefined();
		expect(actionForKey('KeyA', 'q', map)).toBe('left');
		expect(actionForKey('Digit1', '&', map)).toBe('slot1');
	});
	it('a layout with no Latin letters keeps the physical position', () => {
		expect(actionForKey('KeyM', 'ь', map)).toBe('toggleMap');
		expect(actionForKey('KeyI', 'Dead', map)).toBe('inventory');
	});
	it('a letter action bound to a non-letter key works by position', () => {
		const custom = buildKeyToAction({ ...DEFAULT_KEYBINDINGS, inventory: 'Tab', toggleMap: 'Digit0' });
		expect(actionForKey('Tab', 'Tab', custom)).toBe('inventory');
		expect(actionForKey('Digit0', '0', custom)).toBe('toggleMap');
		expect(actionForKey('Digit0', 'à', custom)).toBe('toggleMap');
	});
});

describe('bindingFromEvent', () => {
	it('stores the typed letter for a letter action, the physical key otherwise', () => {
		expect(bindingFromEvent('toggleMap', 'Semicolon', 'm')).toBe('KeyM'); // AZERTY M
		expect(bindingFromEvent('inventory', 'KeyQ', 'a')).toBe('KeyA');
		expect(bindingFromEvent('forward', 'KeyW', 'z')).toBe('KeyW'); // movement: physical
		expect(bindingFromEvent('toggleMap', 'Digit5', '(')).toBe('Digit5');
		expect(bindingFromEvent('toggleMap', 'KeyM', 'ь')).toBe('KeyM');
	});
});
