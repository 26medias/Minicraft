/**
 * The edit kind of a world write that carries no kind (spec C section 6, C20): the multiplayer host sees only `edit` frames
 * with the old and the new id, so it guesses the kind from the two ids. Pure reads of `BLOCKS`.
 *
 * - the same id, or an id outside the catalog: `world`.
 * - the new id is air: `mine`. The old id is air: `place`.
 * - the same row and the same fullness (a facing change of the one block): `rotate`.
 * - anything else, including a full to empty swap of the host: `replace`.
 */
import { AIR, BLOCKS } from '../data/blocks.data';
import type { EditKind } from './types';
import { variantInfo } from './variants';

export function inferKind(oldId: number, newId: number): EditKind {
	if (oldId === newId || BLOCKS[oldId] === undefined || BLOCKS[newId] === undefined) return 'world';
	if (newId === AIR) return 'mine';
	if (oldId === AIR) return 'place';
	const a = variantInfo(oldId), b = variantInfo(newId);
	if (a !== null && b !== null && a.base === b.base && a.empty === b.empty) return 'rotate';
	return 'replace';
}
