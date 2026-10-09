/**
 * Tile helpers for pack authors (mod system spec §3.3). Pack tiles are code-drawn `DerivedTexture` rows keyed by
 * tile name: one real PNG `source`, a tint, an optional 8×7 picture drawn over the tile (`over`). The helpers return
 * the block's tile names (`tiles`) and the rows to put in `PackDef.derivedTextures` (`rows`).
 * Imports types only, so a pack file can import this module without touching `BLOCKS`.
 */
import type { DerivedTexture, Rgb } from '../data/atlas-derive';
import type { EmptyOnlyTiles, FacingTiles, PlainTiles } from './types';

/** A picture 7 rows × 8 cells, '#' = drawn. Pointing right. */
export const ARROW_RIGHT: readonly string[] = [
	'........',
	'.....#..',
	'......#.',
	'.#######',
	'......#.',
	'.....#..',
	'........',
];
/** A cross, 7 rows × 8 cells: the mark of an empty block. */
export const EMPTY_MARK: readonly string[] = [
	'........',
	'.#....#.',
	'..#..#..',
	'...##...',
	'..#..#..',
	'.#....#.',
	'........',
];
/** Clockwise quarter turns that make the top arrow point toward the PNG bottom (N), right (E), top (S), left (W). */
export const FACING_ARROW_TURNS: readonly number[] = [1, 0, 3, 2];

const FULL_MARK: Rgb = [0xf4, 0xf4, 0xf4];
const EMPTY_TINT: Rgb = [0x90, 0x90, 0x90];
const EMPTY_MARK_COLOUR: Rgb = [0x30, 0x30, 0x30];

/** Turns a picture clockwise by `quarterTurns` (any integer). A 7-row × 8-cell picture becomes 8 rows × 7 cells. */
export function rotatedIcon(icon: readonly string[], quarterTurns: number): string[] {
	let cur = [...icon];
	const turns = ((quarterTurns % 4) + 4) % 4;
	for (let t = 0; t < turns; t++) {
		const h = cur.length, w = cur[0].length;
		const next: string[] = [];
		for (let r = 0; r < w; r++) {
			let row = '';
			for (let c = 0; c < h; c++) row += cur[h - 1 - c][r];
			next.push(row);
		}
		cur = next;
	}
	return cur;
}

const row = (source: string, tint: Rgb, over?: { icon: string[]; colour: Rgb }): DerivedTexture => (over ? { source, tint, over } : { source, tint });

/** One tile, optionally with a picture. */
export function plainTile(name: string, source: string, tint: Rgb, icon?: readonly string[]): { tiles: PlainTiles; rows: Record<string, DerivedTexture> } {
	return { tiles: { all: name }, rows: { [name]: row(source, tint, icon ? { icon: [...icon], colour: FULL_MARK } : undefined) } };
}

/** Six tiles: front, side, top, and the three grey ones with a mark. `icon` is the front picture. */
export function emptyOnlyTiles(prefix: string, source: string, tint: Rgb, icon: readonly string[]): { tiles: EmptyOnlyTiles; rows: Record<string, DerivedTexture> } {
	const tiles: EmptyOnlyTiles = {
		front: `${prefix}_front`, side: `${prefix}_side`, top: `${prefix}_top`,
		frontEmpty: `${prefix}_front_empty`, sideEmpty: `${prefix}_side_empty`, topEmpty: `${prefix}_top_empty`,
	};
	const rows: Record<string, DerivedTexture> = {
		[tiles.front]: row(source, tint, { icon: [...icon], colour: FULL_MARK }),
		[tiles.side]: row(source, tint),
		[tiles.top]: row(source, tint),
		[tiles.frontEmpty]: row(source, EMPTY_TINT, { icon: [...EMPTY_MARK], colour: EMPTY_MARK_COLOUR }),
		[tiles.sideEmpty]: row(source, EMPTY_TINT, { icon: [...EMPTY_MARK], colour: EMPTY_MARK_COLOUR }),
		[tiles.topEmpty]: row(source, EMPTY_TINT, { icon: [...EMPTY_MARK], colour: EMPTY_MARK_COLOUR }),
	};
	return { tiles, rows };
}

/**
 * Twelve tiles: `<prefix>_front`, `_side`, `_top_n/e/s/w` and the same with `_empty`. The top arrows are built in:
 * measured on the real mesher, the top face's PNG up is south and PNG left is west, so facing N draws the arrow
 * toward the PNG bottom, E toward the right, S toward the top, W toward the left. A rotated arrow is 7 cells wide
 * and 8 tall and sits half a pixel off the tile centre (accepted).
 */
export function facingTiles(prefix: string, source: string, tint: Rgb, icon: readonly string[]): { tiles: FacingTiles; rows: Record<string, DerivedTexture> } {
	const dirs = ['n', 'e', 's', 'w'] as const;
	const top = dirs.map((d) => `${prefix}_top_${d}`) as unknown as FacingTiles['top'];
	const topEmpty = dirs.map((d) => `${prefix}_top_${d}_empty`) as unknown as FacingTiles['topEmpty'];
	const tiles: FacingTiles = {
		front: `${prefix}_front`, side: `${prefix}_side`, top,
		frontEmpty: `${prefix}_front_empty`, sideEmpty: `${prefix}_side_empty`, topEmpty,
	};
	const rows: Record<string, DerivedTexture> = {
		[tiles.front]: row(source, tint, { icon: [...icon], colour: FULL_MARK }),
		[tiles.side]: row(source, tint),
		[tiles.frontEmpty]: row(source, EMPTY_TINT, { icon: [...EMPTY_MARK], colour: EMPTY_MARK_COLOUR }),
		[tiles.sideEmpty]: row(source, EMPTY_TINT, { icon: [...EMPTY_MARK], colour: EMPTY_MARK_COLOUR }),
	};
	for (let f = 0; f < 4; f++) {
		const arrow = rotatedIcon(ARROW_RIGHT, FACING_ARROW_TURNS[f]);
		rows[top[f]] = row(source, tint, { icon: arrow, colour: FULL_MARK });
		rows[topEmpty[f]] = row(source, EMPTY_TINT, { icon: arrow, colour: EMPTY_MARK_COLOUR });
	}
	return { tiles, rows };
}
