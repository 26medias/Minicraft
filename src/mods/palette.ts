/**
 * The owner colours of the multiplayer Treasure Siege (spec C section 6): fixed, by roster order, so that the same
 * player has the same colour in the mob renderer, the markers and the HUD. Pure data.
 */
export const OWNER_PALETTE: readonly { name: string; hex: string }[] = [
	{ name: 'Orange', hex: '#ff8a00' },
	{ name: 'Blue', hex: '#3a5bff' },
	{ name: 'Pink', hex: '#ff2fd0' },
	{ name: 'Cyan', hex: '#00e5ff' },
];

/** The hex colour of the i-th player of the roster (0-based). It wraps after four; a negative index is safe. */
export function colorForRosterIndex(i: number): string {
	const n = OWNER_PALETTE.length;
	return OWNER_PALETTE[((Math.trunc(i) % n) + n) % n].hex;
}
