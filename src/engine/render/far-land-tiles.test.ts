import { describe, expect, it } from 'vitest';
import { DISC, ICE_Y, SKIRT, buildTile, lodFor, selectTiles } from './far-land-tiles';
import { buildEstimate, emptyMap, MAP_SIZE } from '../world/world-map';
import { columnFor } from '../world/v3/columns';
import { BLOCKS } from '../../data/blocks.data';
import { bendPoint } from './planet-bend';
import { FLATTEN_FROM, FLATTEN_TO, curveFor, radiusFor, squashFor } from '../world/planet-view';

const table = new Uint8Array(BLOCKS.length * 3).fill(100);
const flatMap = (y: number) => { const m = emptyMap(); for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) m.rgba[i * 4 + 3] = y; return m; };
const ringMounted = (pcx: number, pcz: number, r: number) => (i: number) => {
	const cx = Math.floor(i / 32), cz = i % 32;
	const dx = Math.min(Math.abs(cx - pcx), 32 - Math.abs(cx - pcx));
	return dx <= r && Math.abs(cz - pcz) <= r;
};

describe('far-land tiles', () => {
	it('a flat tile (open sea) is one top quad and four deep skirts', () => {
		const g = buildTile(flatMap(120), 3, 5, 2);
		expect(g.indices.length / 3).toBe(2 + 4 * 2);
		let minY = Infinity;
		for (let i = 1; i < g.positions.length; i += 3) minY = Math.min(minY, g.positions[i]);
		expect(minY).toBe(121 - SKIRT);
	});

	it('tiles beyond the z walls are the ice shelf, a few blocks above sea', () => {
		const g = buildTile(flatMap(120), 3, -1, 4);
		let maxY = -Infinity;
		for (let i = 1; i < g.positions.length; i += 3) maxY = Math.max(maxY, g.positions[i]);
		expect(maxY).toBe(ICE_Y + 1);
	});

	it('selection: every tile inside the disc, at one image only, never under a mounted chunk', () => {
		for (const cam of [[511.5, 140, 256], [0.5, 600, 256], [256, 300, 2]] as const) {
			const pcx = Math.floor(((cam[0] % 512) + 512) % 512 / 16), pcz = Math.floor(cam[2] / 16);
			const mounted = ringMounted(pcx, pcz, 6);
			const picks = selectTiles(cam[0], cam[1], cam[2], mounted);
			const seen = new Set<string>();
			for (const p of picks) {
				const key = `${p.tx},${p.tz}`;
				expect(seen.has(key)).toBe(false); // never two images of one tile
				seen.add(key);
				expect(Math.hypot(p.ox + 8 - cam[0], p.tz * 16 + 8 - cam[2])).toBeLessThanOrEqual(DISC);
				expect(p.tx).toBeGreaterThanOrEqual(0);
				expect(p.tx).toBeLessThan(32);
				if (p.tz >= 0 && p.tz < 32) expect(mounted(p.tx * 32 + p.tz)).toBe(false);
			}
		}
	});

	it('looking out from z = 2 the ice shelf is selected', () => {
		const picks = selectTiles(256, 140, 2, () => false);
		expect(picks.some((p) => p.tz < 0)).toBe(true);
	});

	it('stays under 100 k triangles at every height on a real map (seed 3)', { timeout: 30_000 }, () => {
		const m = buildEstimate(3, table, (s, x, z) => columnFor(3, s, x, z));
		for (const y of [141.6, 201.6, 257.6, 601.6]) {
			const picks = selectTiles(300, y, 280, ringMounted(18, 17, 6));
			let tris = 0;
			for (const p of picks) tris += buildTile(m, p.tx, p.tz, p.step).indices.length / 3;
			expect(tris).toBeLessThan(100_000); // measured 74.7 k at y 140, 15.6 k at y 600
		}
	});

	it('LOD by distance', () => {
		expect(lodFor(100)).toBe(2);
		expect(lodFor(200)).toBe(4);
		expect(lodFor(500)).toBe(8);
	});

	it('the disc edge never shows above the limb: flattened heights at arc ≥ 240 are behind the planet (camera y 130–600)', () => {
		const flat = (d: number) => { const t = Math.min(1, Math.max(0, (d - FLATTEN_FROM) / (FLATTEN_TO - FLATTEN_FROM))); return t * t * (3 - 2 * t); };
		const hidden = (C: { x: number; y: number; z: number }, Q: { x: number; y: number; z: number }, R: number, sq: number) => {
			const cy = 120 - R, rad = R + (1 - sq) - 1e-6;
			const dx = Q.x - C.x, dy = Q.y - C.y, dz = Q.z - C.z, L = Math.hypot(dx, dy, dz);
			const uy = dy / L, oy = C.y - cy;
			const b = oy * uy, c = oy * oy - rad * rad, disc = b * b - c;
			if (disc < 0) return false;
			const t = -b - Math.sqrt(disc);
			return t > 0 && t < L - 1e-3;
		};
		let visible = 0;
		for (let ey = 130; ey <= 601; ey += 5) {
			const k = curveFor(ey - 120), R = radiusFor(ey - 120), sq = squashFor(ey, 256), C = { x: 0, y: ey, z: 0 };
			for (let d = 240; d <= 256; d++) for (const raw of [121, 140, 200, 256]) {
				const y = raw + (121 - raw) * flat(d);
				if (!hidden(C, bendPoint({ x: d, y, z: 0 }, C, k, sq, { x: 0, y: 0, z: 0 }), R, sq)) visible++;
			}
		}
		expect(visible).toBe(0); // without flattening: 4845 visible (c-probes/check-edge.ts)
	});
});
