import { ACTIONS, type Action } from '../data/keybindings.data';

export type GateState = { frozen: boolean; inventoryOpen: boolean; pickerOpen: boolean; pauseOpen?: boolean; mapOpen?: boolean };

/**
 * Which key events main.ts acts on. Keyup is always processed so the held-key
 * flags stay truthful; keydown is dropped behind the freeze, the pause menu and the I screen.
 */
export function shouldHandleKey(down: boolean, action: Action, s: GateState): boolean {
	if (!down) return true;
	if (s.frozen || s.pauseOpen) return false;
	if (s.inventoryOpen) return action === 'inventory' || action.startsWith('slot');
	// The map (docs/map.md) is a modal screen: only M, which closes it.
	if (s.mapOpen) return action === 'toggleMap';
	// The colour picker is a modal too: neither the I screen, a pickaxe switch nor the map may start behind it.
	if (s.pickerOpen && (action === 'inventory' || action === 'cyclePickaxe' || action === 'toggleMap')) return false;
	return true;
}
/**
 * e.code → action for the keydown/keyup handlers. `''` is the unbound value (spec §11): it is
 * skipped, because a key the browser cannot identify reports e.code === '' and must do nothing.
 * Two actions on one code: the later one in ACTIONS wins, as main.ts's loop always did.
 */
export function buildKeyToAction(bindings: Record<Action, string>): Record<string, Action> {
	const out: Record<string, Action> = {};
	for (const action of ACTIONS) {
		const code = bindings[action];
		if (code) out[code] = action;
	}
	return out;
}

/**
 * Actions named after a letter (I for Inventory, M for Map…): they follow the letter the key types,
 * so M opens the map on an AZERTY keyboard too (docs/map.md, "Keys"). Movement, jump, the slots and
 * the symbol keys stay physical: on AZERTY, walking is Z Q S D, where W A S D sit on QWERTY.
 */
export const LETTER_ACTIONS: ReadonlySet<Action> = new Set<Action>([
	'toggleFly', 'ignite', 'pickLightColor', 'inventory', 'cyclePickaxe', 'toggleVoice', 'toggleMap',
]);

const LETTER = /^[a-z]$/;
const LETTER_CODE = /^Key[A-Z]$/;

/**
 * The action for a key event. A letter action bound to a letter (`KeyM`) fires on the key that
 * types that letter, wherever it sits; it does not fire on the key at QWERTY's M position when that
 * key types something else (AZERTY's ","). When the layout types no Latin letter at all (Cyrillic, a
 * dead key), the physical position is kept. Everything else goes by `e.code`.
 */
export function actionForKey(code: string, key: string, keyToAction: Record<string, Action>): Action | undefined {
	const ch = key.length === 1 ? key.toLowerCase() : '';
	if (LETTER.test(ch)) {
		const byLetter = keyToAction[`Key${ch.toUpperCase()}`];
		if (byLetter && LETTER_ACTIONS.has(byLetter)) return byLetter;
	}
	const byCode = keyToAction[code];
	if (!byCode) return undefined;
	if (LETTER_ACTIONS.has(byCode) && LETTER_CODE.test(code) && /^[\x21-\x7e]$/.test(ch) && ch !== code.slice(3).toLowerCase()) {
		return undefined;
	}
	return byCode;
}

/**
 * What Options stores when a key is pressed to rebind `action`: for a letter action, the letter the
 * key types (`KeyM` for the AZERTY key labelled M); otherwise, and for a key that types no Latin
 * letter, the physical code.
 */
export function bindingFromEvent(action: Action, code: string, key: string): string {
	const ch = key.length === 1 ? key.toLowerCase() : '';
	return LETTER_ACTIONS.has(action) && LETTER.test(ch) ? `Key${ch.toUpperCase()}` : code;
}

/** Physical codes of the sneak key (toys spec §4). Not an Action: it is not rebindable, like Tab. */
const SNEAK_CODES: ReadonlySet<string> = new Set(['ShiftLeft', 'ShiftRight']);

/**
 * The new value of `keys.sneak` for this key event, or null to leave it alone. main.ts needs its own listener
 * for this because onKey returns early for keys with no action. Keyup always clears (like shouldHandleKey);
 * keydown is dropped behind the freeze, the pause menu and the I screen.
 */
export function sneakKeyChange(code: string, down: boolean, s: GateState): boolean | null {
	if (!SNEAK_CODES.has(code)) return null;
	if (!down) return false;
	if (s.frozen || s.inventoryOpen || s.pauseOpen || s.mapOpen) return null;
	return true;
}
