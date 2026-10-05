import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FarLand, overlayEditCells } from './far-land';
import { buildTile, selectTiles } from './far-land-tiles';
import { BLOCKS, BLOCK_BY_NAME } from '../../data/blocks.data';
import { Chunk } from '../world/chunk';
import { generateChunk } from '../world/generation';
import { ChunkOverlay } from '../world/overlay';
import { MAP_SIZE } from '../world/world-map';

const table = new Uint8Array(BLOCKS.length * 3).fill(100);
const ring = (pcx: number, pcz: number, r: number) => (i: number) => {
	const cx = Math.floor(i / 32), cz = i % 32;
	const dx = Math.min(Math.abs(cx - pcx), 32 - Math.abs(cx - pcx));
	return dx <= r && Math.abs(cz - pcz) <= r;
};
const texelY = (f: FarLand, x: number, z: number) => f.mapData.rgba[(z * MAP_SIZE + x) * 4 + 3];
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

describe('FarLand', () => {
	it('patches its shader: flattens toward the disc edge (vertex), fades to the sea colour (fragment), wired to the planet', () => {
		const f = new FarLand(null);
		const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader };
		f.material.onBeforeCompile(shader as unknown as Shader, {} as THREE.WebGLRenderer);
		expect(shader.vertexShader).toContain('smoothstep( 190.0, 240.0');
		expect(shader.vertexShader).toContain('transformed.y = mix( transformed.y,');
		expect(shader.fragmentShader).toContain('mix( vColor, uSeaColor, vFlat )');
		expect(shader.uniforms.uCurve).toBeDefined();
		expect(shader.uniforms.uSeaColor).toBeDefined();
	});

	it('in orbit it draws the land (seed 3), under 100 k triangles', { timeout: 30_000 }, () => {
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table);
		f.update(new THREE.Vector3(300, 601.6, 280), ring(18, 17, 6), 1, true);
		const s = f.stats();
		expect(s.ready).toBe(true);
		expect(f.group.visible).toBe(true);
		expect(s.tiles).toBeGreaterThan(s.iceTiles);
		expect(s.triangles).toBeGreaterThan(0);
		expect(s.triangles).toBeLessThan(100_000);
		// "See far away" off: nothing, even with the fog open.
		f.update(new THREE.Vector3(300, 601.6, 280), ring(18, 17, 6), 1, true, false);
		expect(f.stats().tiles).toBe(0);
		expect(f.stats().triangles).toBe(0);
		expect(f.group.visible).toBe(false);
	});

	it('at walking height it draws only the ice shelf: some by the z wall, nothing in the middle of the world', { timeout: 30_000 }, () => {
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table);
		f.update(new THREE.Vector3(256, 141.6, 2), ring(16, 0, 6), 1, false);
		const wall = f.stats();
		expect(wall.iceTiles).toBeGreaterThan(0);
		expect(wall.tiles).toBe(wall.iceTiles);
		expect(wall.triangles).toBeGreaterThan(0);
		expect(f.group.visible).toBe(true);
		f.update(new THREE.Vector3(256, 141.6, 256), ring(16, 16, 6), 2, false);
		expect(f.stats().triangles).toBe(0);
		expect(f.group.visible).toBe(false);
		// "See far away" off: no ice either (the switch means off).
		f.update(new THREE.Vector3(256, 141.6, 2), ring(16, 0, 6), 3, false, false);
		expect(f.stats().iceTiles).toBe(0);
		expect(f.group.visible).toBe(false);
	});

	it('an old build shows from orbit without being visited this session (seed 3, a 10×10 roof at y 230 in chunk (5,5))', { timeout: 30_000 }, () => {
		const c = new Chunk(5, 5, 256);
		generateChunk(c, 3, 3); // its hill tops out at y 221
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let lz = 0; lz < 10; lz++) for (let lx = 0; lx < 10; lx++) c.set(lx, 230, lz, stone);
		c.modified = true;
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table, { chunks: [c] });
		expect(texelY(f, 85, 85)).toBe(230); // kept when the estimate arrived
		const picks = selectTiles(88, 601.6, 88, () => false);
		expect(picks.some((p) => p.tx === 5 && p.tz === 5)).toBe(true);
		const g = buildTile(f.mapData, 5, 5, 8);
		let maxY = -Infinity;
		for (let i = 1; i < g.positions.length; i += 3) maxY = Math.max(maxY, g.positions[i]);
		expect(maxY).toBe(231);
	});

	it('a friend’s build from the multiplayer overlay shows too, and survives the estimate', { timeout: 30_000 }, () => {
		const o = new ChunkOverlay();
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let x = 300; x < 304; x++) o.set(x, 240, 200, stone, 0, 0);
		o.set(310, 100, 200, 0, 0, 0); // a dug cell: never lowers the map
		const cells = overlayEditCells(o);
		expect(cells).toHaveLength(5);
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table, { cells });
		expect(texelY(f, 301, 200)).toBe(240);
		expect(texelY(f, 310, 200)).not.toBe(100);
	});

	it('live remote edits (review): a friend’s block far away raises the globe at once, digging waits, a real chunk wins, and a late estimate keeps it', { timeout: 30_000 }, () => {
		const stone = BLOCK_BY_NAME['stone'].id;
		// An estimated tile: a placed block above the top raises it; a removal cannot lower an estimate.
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table);
		const top = texelY(f, 301, 200);
		expect(top).toBeLessThan(240);
		f.editCell(301, 240, 200, stone);
		expect(texelY(f, 301, 200)).toBe(240);
		f.editCell(301, 240, 200, 0);
		expect(texelY(f, 301, 200)).toBe(240); // documented: the block below is unknown until the chunk loads
		// A tile patched from a real chunk is skipped: the chunk re-patches itself when re-meshed.
		const c = new Chunk(5, 5, 256);
		generateChunk(c, 3, 3);
		f.patch(c);
		const real = texelY(f, 85, 85);
		f.editCell(85, 250, 85, stone);
		expect(texelY(f, 85, 85)).toBe(real);
		// The estimate arrives after the edit (worker path): the edit is kept.
		const fake = { onmessage: null as ((e: MessageEvent) => void) | null, postMessage: () => {} } as unknown as Worker;
		const g = new FarLand(() => fake);
		g.setWorld({ seed: 3, gen: 3 }, table);
		g.editCell(301, 240, 200, stone);
		fake.onmessage?.({ data: { token: 1, rgba: new Uint8Array(MAP_SIZE * MAP_SIZE * 4) } } as MessageEvent);
		expect(texelY(g, 301, 200)).toBe(240);
	});
});
