/**
 * What this keyboard prints on a physical key, when the browser can tell (Chromium's Keyboard Map
 * API; Firefox and Safari cannot, and the QWERTY name is shown). Loaded once at start-up.
 */
let layout: Map<string, string> | null = null;

export async function loadKeyboardLayout(): Promise<void> {
	try {
		const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
		if (kb?.getLayoutMap) layout = new Map(await kb.getLayoutMap());
	} catch {
		layout = null;
	}
}

/** The key's printed letter, upper case ('KeyW' → 'Z' on AZERTY), or null when unknown or not a letter. */
export function layoutLabel(code: string): string | null {
	const c = layout?.get(code);
	return c && /^\p{L}$/u.test(c) ? c.toUpperCase() : null;
}
