import { type Action, visibleActions } from '../data/keybindings.data';
import { needsTurn, variantInfo } from '../mods/variants';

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
	// The colour picker is a modal too: neither the I screen, a pickaxe switch, the map nor a turn may start behind it.
	if (s.pickerOpen && (action === 'inventory' || action === 'cyclePickaxe' || action === 'toggleMap' || action === 'rotate' || action === 'cycleShape')) return false;
	return true;
}
/**
 * e.code → action for the keydown/keyup handlers. `''` is the unbound value (spec §11): it is
 * skipped, because a key the browser cannot identify reports e.code === '' and must do nothing.
 * Two actions on one code: the later one in ACTIONS wins, as main.ts's loop always did.
 * `hasFacing` (hasFacingBlocks()): with no facing block compiled in `rotate` is not mapped at all, so the R key does nothing
 * there. With one, `rotate` still gives way to any other action on the same code: the player chose that action's key, while
 * rotate's KeyR is only a default, and "the later action wins" would silently kill Ignite rebound to R (mod system spec §4).
 */
export function buildKeyToAction(bindings: Record<Action, string>, hasFacing = false): Record<string, Action> {
	const out: Record<string, Action> = {};
	for (const action of visibleActions(hasFacing)) {
		const code = bindings[action];
		if (code && action !== 'rotate') out[code] = action;
	}
	const turn = bindings.rotate;
	if (hasFacing && turn && !(turn in out)) out[turn] = 'rotate';
	return out;
}

/**
 * Actions named after a letter (I for Inventory, M for Map…): they follow the letter the key types,
 * so M opens the map on an AZERTY keyboard too (docs/map.md, "Keys"). Movement, jump, the slots and
 * the symbol keys stay physical: on AZERTY, walking is Z Q S D, where W A S D sit on QWERTY.
 */
export const LETTER_ACTIONS: ReadonlySet<Action> = new Set<Action>([
	'toggleFly', 'ignite', 'pickLightColor', 'inventory', 'cyclePickaxe', 'toggleVoice', 'toggleMap', 'rotate', 'cycleShape',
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

/** The part of a KeyboardEvent the R key reads. */
export type RotateKeyEvent = { repeat: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean };

/**
 * Whether this R keydown turns the aimed block (mod system spec §4). Not with no facing block compiled in, not on a held key,
 * not behind a modal (the colour picker, the freeze, the I screen, the pause menu, the map), and not in any Ctrl, Meta or Alt
 * combination. It never calls preventDefault, so Ctrl+R / Cmd+R still reload the page.
 */
export function rotateKeyAction(e: RotateKeyEvent, s: GateState & { hasFacing: boolean }): boolean {
	if (!s.hasFacing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
	return shouldHandleKey(true, 'rotate', s);
}

/**
 * The "Press R to turn it." toast: the first placed block that NEEDS turning (a facing row whose pack sets `needsTurn`, any id of its row)
 * while it has not been shown yet. A facing block that aims itself (a turret) does not show it.
 */
export function needsRotateHint(placedId: number, alreadyShown: boolean): boolean {
	return !alreadyShown && variantInfo(placedId)?.facing != null && needsTurn(placedId);
}
