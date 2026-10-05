// Geotag colours (docs/geotags.md): one of 8 fixed colours per `type`, shared by the minimap and the M map.
// Pure. A type's colour is an FNV-1a hash of its characters, so every client draws a type the same way.

/** Vivid on purpose: they must read over grass, sand, snow and water alike. */
export const TAG_PALETTE: readonly string[] = [
	'#ff4d4d', // 0 red
	'#ffa31a', // 1 orange
	'#ffe14d', // 2 yellow
	'#4dff88', // 3 green
	'#33e0ff', // 4 cyan
	'#4d7dff', // 5 blue
	'#b24dff', // 6 purple
	'#ff4dd2', // 7 pink
];

/** FNV-1a, 32 bit, over the UTF-16 code units. */
function fnv1a(s: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h;
}

export function tagColor(type: string): string {
	return TAG_PALETTE[fnv1a(type) % TAG_PALETTE.length];
}
