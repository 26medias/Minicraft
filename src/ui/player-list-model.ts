// The multiplayer player list above the minimap (docs/voice.md): who is here, and who is talking.

/** `voice`: streaming their microphone; `ready`: voice turned on in their game menu (they can hear). */
export type ListedPlayer = { id: number; name: string; skin: string; voice: boolean; ready: boolean; bot: boolean };
export type PlayerRow = ListedPlayer & { self: boolean };

/** You first, then everyone else by player id (join order). */
export function playerRows(self: ListedPlayer, others: Iterable<ListedPlayer>): PlayerRow[] {
	const rest = [...others].filter((p) => p.id !== self.id).sort((a, b) => a.id - b.id);
	return [{ ...self, self: true }, ...rest.map((p) => ({ ...p, self: false }))];
}

export type VoiceState = 'on' | 'ready' | 'off';

/** Talking (streaming the microphone), listening (voice on, microphone off), or voice off. */
export function voiceState(p: Pick<ListedPlayer, 'voice' | 'ready'>): VoiceState {
	return p.voice ? 'on' : p.ready ? 'ready' : 'off';
}

/** The icon between the face and the name. */
export function voiceIcon(s: VoiceState): string {
	return s === 'on' ? '🔊' : s === 'ready' ? '🔈' : '🔇';
}

/** The icon's tooltip. */
export function voiceTitle(s: VoiceState): string {
	return s === 'on' ? 'Talking' : s === 'ready' ? 'Can hear, microphone off' : 'Voice off';
}
