/**
 * Voice is opt-in (docs/voice.md): off until the player turns it on in the game menu. Per device,
 * under its own key like the graphics switches.
 */
const KEY = 'minicraft:v1:voice';

export function loadVoiceEnabled(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): boolean {
	try {
		const raw = storage?.getItem(KEY);
		if (!raw) return false;
		return (JSON.parse(raw) as { enabled?: unknown }).enabled === true;
	} catch {
		return false;
	}
}

export function saveVoiceEnabled(enabled: boolean, storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): void {
	try {
		storage?.setItem(KEY, JSON.stringify({ enabled }));
	} catch {
		// storage full or blocked: the choice still applies for this game
	}
}
