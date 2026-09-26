// The multiplayer player list above the minimap (docs/voice.md): who is here, and who is talking.

export type ListedPlayer = { id: number; name: string; skin: string; voice: boolean; bot: boolean };
export type PlayerRow = ListedPlayer & { self: boolean };

/** You first, then everyone else by player id (join order). */
export function playerRows(self: ListedPlayer, others: Iterable<ListedPlayer>): PlayerRow[] {
	const rest = [...others].filter((p) => p.id !== self.id).sort((a, b) => a.id - b.id);
	return [{ ...self, self: true }, ...rest.map((p) => ({ ...p, self: false }))];
}

/** The icon between the face and the name: a speaker while the player streams their microphone. */
export function voiceIcon(voice: boolean): string {
	return voice ? '🔊' : '🔇';
}
