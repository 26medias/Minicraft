import type { Action } from '../data/keybindings.data';
import { CONTROL_ROWS, SLOT_ACTIONS } from '../data/controls.data';
import { LETTER_ACTIONS, buildKeyToAction } from '../game/input-gate';

const NAMED: Record<string, string> = {
	Space: 'Space', Equal: '=', Minus: '-', ShiftLeft: 'Shift', ShiftRight: 'Shift', Escape: 'Esc',
	Backquote: '`', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',',
	Period: '.', Slash: '/', Backslash: '\\', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
};

/** A key code as the Controls view shows it: 'KeyW' → 'W', 'Equal' → '=', 'Numpad3' → 'Num 3'. */
export function keyText(code: string): string {
	const named = NAMED[code];
	if (named) return named;
	const m = /^(Key|Digit|Numpad)(.+)$/.exec(code);
	if (!m) return code;
	return m[1] === 'Numpad' ? `Num ${m[2]}` : m[2];
}

export type ControlLine = { does: string; keys: string };

/**
 * The rows the Controls view shows for these bindings (spec §3.5). A key is shown only on the action
 * it really triggers (buildKeyToAction: a code bound twice goes to the later action), an unbound key
 * is left out, and a row with no key left is dropped. `hasFacing` (hasFacingBlocks()) lets R hold a key: without a facing block
 * the key map has no `rotate`, so its row has no live key and is dropped (mod system spec §4).
 */
export function controlRows(bindings: Record<Action, string>, layout: (code: string) => string | null = () => null, hasFacing = false): ControlLine[] {
	// A letter action shows its letter; a physical letter key (walking) shows what this keyboard prints
	// on it when the browser can tell (AZERTY: Z Q S D), else the QWERTY name.
	const label = (a: Action, code: string): string =>
		!LETTER_ACTIONS.has(a) && /^Key[A-Z]$/.test(code) ? (layout(code) ?? keyText(code)) : keyText(code);
	const winner = buildKeyToAction(bindings, hasFacing);
	const live = (a: Action): string => {
		const code = bindings[a];
		return code !== '' && winner[code] === a ? code : '';
	};
	const out: ControlLine[] = [];
	for (const r of CONTROL_ROWS) {
		if ('fixed' in r) {
			out.push({ does: r.does, keys: r.fixed });
		} else if ('slots' in r) {
			const codes = SLOT_ACTIONS.map(live);
			const digits = codes.every((c, i) => c === `Digit${i + 1}`);
			const shown = digits ? '1 – 9' : codes.filter((c) => c !== '').map(keyText).join(' ');
			out.push({ does: r.does, keys: shown === '' ? 'Tab' : `${shown}, Tab` });
		} else {
			const keys = r.actions.map((a) => [a, live(a)] as const).filter(([, c]) => c !== '');
			if (keys.length > 0) out.push({ does: r.does, keys: keys.map(([a, c]) => label(a, c)).join(r.sep) });
		}
	}
	return out;
}
