/**
 * How a typed code is folded before it is compared (cheat codes spec §4, and the Mod API `onCode` hook). Pure and import-free, so the
 * mod host can use it without pulling the cheat tables in. NFKD folds Unicode and drops combining marks, then the text is lower-cased and
 * only a–z and 0–9 are kept: case, punctuation and every space are ignored.
 */
export function normalizeCode(s: string): string {
	return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
