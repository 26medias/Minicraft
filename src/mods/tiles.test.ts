import { describe, it, expect } from 'vitest';
import { ARROW_RIGHT, emptyOnlyTiles, facingTiles, plainTile, rotatedIcon, FACING_ARROW_TURNS } from './tiles';
import { greyTint, iconOver, type DerivedTexture } from '../data/atlas-derive';
import { readTile } from '../data/texture-test-util';

const ICON = ['.#......', '.##.....', '.###....', '.####...', '.###....', '.##.....', '.#......'];
const TINT: [number, number, number] = [0x60, 0x90, 0xe0];

/** The tile exactly as build-atlas draws it: grey-tint the source, then the `over` icon in its colour. */
async function render(row: DerivedTexture): Promise<Uint8Array> {
	const px = greyTint(await readTile(row.source), row.tint, row.targetLum);
	return row.over ? iconOver(px, row.over.icon, row.over.colour) : px;
}
/** The pixels of `colour` in a rendered tile, as [x, y]. */
function pixelsOf(tile: Uint8Array, colour: readonly number[]): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	for (let i = 0; i < 256; i++) if (colour.every((c, k) => tile[i * 4 + k] === c)) out.push([i % 16, Math.floor(i / 16)]);
	return out;
}
const centroid = (ps: Array<[number, number]>): [number, number] => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

describe('rotatedIcon', () => {
	it('turns a picture clockwise by quarter turns: 7 rows of 8 become 8 rows of 7, four turns come back, turns wrap', () => {
		// Catches a counter-clockwise turn (every arrow would point the wrong way) and a swapped width and height.
		const once = rotatedIcon(ICON, 1);
		expect(once).toHaveLength(8);
		for (const row of once) expect(row).toHaveLength(7);
		// The arrow of ICON points right; one clockwise turn points it down: the long bar of the first column becomes the last row's reversed order.
		expect(once[0]).toBe('.......');
		expect(rotatedIcon(ICON, 0)).toEqual(ICON);
		expect(rotatedIcon(ICON, 4)).toEqual(ICON);
		expect(rotatedIcon(ICON, 5)).toEqual(once);
		expect(rotatedIcon(ICON, -3)).toEqual(once);
		expect(rotatedIcon(rotatedIcon(ICON, 1), 3)).toEqual(ICON);
		expect(rotatedIcon(ICON, 2)[0]).toBe([...ICON[6]].reverse().join(''));
	});

	it('a corner cell lands on the next corner clockwise', () => {
		// Catches a transposed (not rotated) result: top-left goes to top-right on a clockwise turn.
		const corner = ['#...', '....', '....'];
		expect(rotatedIcon(corner, 1)).toEqual(['..#', '...', '...', '...']);
	});

	it('ARROW_RIGHT is 7 rows of 8 cells, "#" and "." only, and points to the right', () => {
		expect(ARROW_RIGHT).toHaveLength(7);
		for (const row of ARROW_RIGHT) expect(row).toMatch(/^[#.]{8}$/);
		const cells = ARROW_RIGHT.flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [[x, y]] : [])));
		const [cx] = centroid(cells as Array<[number, number]>);
		expect(cx).toBeGreaterThan(3.5);   // the head is on the right: the mass sits right of centre
	});
});

describe('facingTiles', () => {
	const { tiles, rows } = facingTiles('probe_gun', 'iron_block', TINT, ICON);

	it('names twelve tiles <prefix>_front, _side, _top_n/e/s/w and the same with _empty, one derived row each', () => {
		expect(tiles).toEqual({
			front: 'probe_gun_front', side: 'probe_gun_side',
			top: ['probe_gun_top_n', 'probe_gun_top_e', 'probe_gun_top_s', 'probe_gun_top_w'],
			frontEmpty: 'probe_gun_front_empty', sideEmpty: 'probe_gun_side_empty',
			topEmpty: ['probe_gun_top_n_empty', 'probe_gun_top_e_empty', 'probe_gun_top_s_empty', 'probe_gun_top_w_empty'],
		});
		expect(Object.keys(rows).sort()).toEqual([
			'probe_gun_front', 'probe_gun_front_empty', 'probe_gun_side', 'probe_gun_side_empty',
			'probe_gun_top_e', 'probe_gun_top_e_empty', 'probe_gun_top_n', 'probe_gun_top_n_empty',
			'probe_gun_top_s', 'probe_gun_top_s_empty', 'probe_gun_top_w', 'probe_gun_top_w_empty',
		]);
		for (const r of Object.values(rows)) expect(r.source).toBe('iron_block');
	});

	it('the front picture is the icon; the side is the bare tinted source', () => {
		expect(rows.probe_gun_front.over?.icon).toEqual(ICON);
		expect(rows.probe_gun_side.over).toBeUndefined();
		expect(rows.probe_gun_front.tint).toEqual(TINT);
		expect(rows.probe_gun_side.tint).toEqual(TINT);
	});

	it('the top arrow points to the PNG bottom for N, right for E, top for S, left for W (pixel direction per facing)', async () => {
		// Measured on the real mesher (spec §3.3): the top face's PNG up is south, PNG left is west. Catches a table
		// of turns that is off by one facing, or a rotation in the wrong direction: the centroid of the arrow pixels
		// would sit on the wrong side of the tile centre.
		const dir = async (key: string) => {
			const ps = pixelsOf(await render(rows[key]), [...rows[key].over!.colour, 255]);
			expect(ps.length).toBeGreaterThan(8);
			const [cx, cy] = centroid(ps);
			return [cx - 7.5, cy - 7.5];   // from the tile centre; y grows toward the PNG bottom
		};
		const n = await dir('probe_gun_top_n'), e = await dir('probe_gun_top_e'), s = await dir('probe_gun_top_s'), w = await dir('probe_gun_top_w');
		expect(n[1]).toBeGreaterThan(0.5); expect(Math.abs(n[0])).toBeLessThan(1);
		expect(e[0]).toBeGreaterThan(0.5); expect(Math.abs(e[1])).toBeLessThan(1);
		expect(s[1]).toBeLessThan(-0.5); expect(Math.abs(s[0])).toBeLessThan(1);
		expect(w[0]).toBeLessThan(-0.5); expect(Math.abs(w[1])).toBeLessThan(1);
		// The same holds for the empty tops.
		const ne = await dir('probe_gun_top_n_empty'), ee = await dir('probe_gun_top_e_empty');
		expect(ne[1]).toBeGreaterThan(0.5); expect(ee[0]).toBeGreaterThan(0.5);
		expect(FACING_ARROW_TURNS).toEqual([1, 0, 3, 2]);
	});

	it('empty tiles are grey with a mark of their own, so colour is not the only sign', async () => {
		// Catches an empty tile that only differs by tint: a colour-blind kid could not tell full from empty.
		for (const key of ['front_empty', 'side_empty', 'top_n_empty', 'top_e_empty', 'top_s_empty', 'top_w_empty']) {
			const row = rows[`probe_gun_${key}`];
			expect(row.over, key).toBeDefined();
			const px = await render(row);
			let spread = 0;
			for (let i = 0; i < 256; i++) spread = Math.max(spread, Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) - Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]));
			expect(spread, `${key} is grey`).toBeLessThan(6);
		}
		// Full tiles keep the pack's colour.
		const full = await render(rows.probe_gun_side);
		let spread = 0;
		for (let i = 0; i < 256; i++) spread = Math.max(spread, Math.max(full[i * 4], full[i * 4 + 2]) - Math.min(full[i * 4], full[i * 4 + 2]));
		expect(spread).toBeGreaterThan(30);
	});
});

describe('emptyOnlyTiles and plainTile', () => {
	it('emptyOnlyTiles makes six names and six rows', () => {
		const { tiles, rows } = emptyOnlyTiles('probe_mine', 'cobblestone', TINT, ICON);
		expect(tiles).toEqual({
			front: 'probe_mine_front', side: 'probe_mine_side', top: 'probe_mine_top',
			frontEmpty: 'probe_mine_front_empty', sideEmpty: 'probe_mine_side_empty', topEmpty: 'probe_mine_top_empty',
		});
		expect(Object.keys(rows).sort()).toEqual(Object.values(tiles).sort());
		for (const k of ['frontEmpty', 'sideEmpty', 'topEmpty'] as const) expect(rows[tiles[k]].over, k).toBeDefined();
		for (const k of ['front', 'side', 'top'] as const) expect(rows[tiles[k]].tint, k).toEqual(TINT);
	});

	it('plainTile makes one row named by the caller; the icon is optional', () => {
		const a = plainTile('probe_ingredient', 'oak_planks', TINT);
		expect(a.tiles).toEqual({ all: 'probe_ingredient' });
		expect(Object.keys(a.rows)).toEqual(['probe_ingredient']);
		expect(a.rows.probe_ingredient.over).toBeUndefined();
		expect(plainTile('probe_ingredient', 'oak_planks', TINT, ICON).rows.probe_ingredient.over?.icon).toEqual(ICON);
	});
});
