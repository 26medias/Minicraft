import { describe, it, expect } from 'vitest';
import { loadVoiceEnabled, saveVoiceEnabled } from './voice-settings';

function mem() {
	const m = new Map<string, string>();
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('voice settings', () => {
	it('is off until turned on, and remembers the choice', () => {
		const s = mem();
		expect(loadVoiceEnabled(s)).toBe(false);
		saveVoiceEnabled(true, s);
		expect(loadVoiceEnabled(s)).toBe(true);
		saveVoiceEnabled(false, s);
		expect(loadVoiceEnabled(s)).toBe(false);
	});

	it('reads anything odd as off', () => {
		for (const raw of ['nope', '{"enabled":"yes"}', 'true', '{}']) {
			expect(loadVoiceEnabled({ getItem: () => raw })).toBe(false);
		}
		expect(loadVoiceEnabled({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
		expect(loadVoiceEnabled(null)).toBe(false);
	});
});
