/**
 * The one lint for every string a child can read (spec B section 9, spec C section 6): at most 12 words per sentence,
 * and no word of the ban list. Pure: no DOM, no game imports. Every owner of a new kid-facing string calls it in a test.
 */

/** Words a seven-year-old's screen must not hold. */
export const KID_BANNED: readonly string[] = ['ammo', 'mod', 'mods', 'damage', 'health', 'kill', 'die', 'dead', 'blood', 'gore'];
export const KID_MAX_WORDS = 12;

/** The problems with one kid-facing string: a sentence over 12 words, or a banned word. */
export function lintKidString(s: string): string[] {
	const errs: string[] = [];
	for (const sentence of s.split(/[.!?]+/)) {
		const words = sentence.split(/\s+/).filter(Boolean);
		if (words.length > KID_MAX_WORDS) errs.push(`sentence of ${words.length} words: "${sentence.trim()}"`);
	}
	for (const w of s.toLowerCase().split(/[^a-z]+/)) if (KID_BANNED.includes(w)) errs.push(`banned word "${w}" in "${s}"`);
	return errs;
}
