import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { skinColor } from '../../data/skins.data';
import type { GeoBox } from '../../net/geotag-box';
import { KingdomStore } from '../../net/kingdoms';
import type { Kingdom } from '../../net/protocol';
import { FIELD_OPACITY, FIELD_SEGMENTS, KingdomFields, OWN_FIELD_OPACITY } from './kingdom-fields';
import { RENDER_SPACE } from './render-space';

function kingdom(owner: string, box: GeoBox): Kingdom {
	// The treasure cell is not read by the field; any cell will do.
	return { owner, name: owner, skin: 'chip', x: box[0], y: box[1], z: box[2], box, created: 1 };
}

/** The mesh's world-space bounds (geometry bounds plus its position), as [min, max] arrays. */
function bounds(mesh: THREE.Mesh): { min: number[]; max: number[] } {
	mesh.geometry.computeBoundingBox();
	const b = mesh.geometry.boundingBox!.clone().translate(mesh.position);
	return { min: b.min.toArray(), max: b.max.toArray() };
}

function setup(list: Kingdom[], you = 'me', wraps = true) {
	RENDER_SPACE.reset(wraps);
	const scene = new THREE.Scene();
	const store = new KingdomStore(256);
	store.reset(list, you);
	const fields = new KingdomFields(scene, store, (k) => store.isMine(k));
	return { scene, store, fields };
}

/** Puts the camera at render x `x` (as the renderer does each frame) and ticks once. */
function tickAt(fields: KingdomFields, x: number, z: number, maxDist = 128, t = 0): void {
	RENDER_SPACE.camX = x;
	fields.tick(x, 70, z, t, maxDist);
}

const INTERIOR: GeoBox = [100, 60, 200, 130, 90, 230];
const SEAM: GeoBox = [490, 60, 100, 8, 90, 130]; // centred on x = 505: 490..511 then 0..8

beforeEach(() => RENDER_SPACE.reset(false));
afterEach(() => RENDER_SPACE.reset(false));

describe('KingdomFields geometry', () => {
	// Red on: a box spanning x1 - x0 (one cell short), or one centred on the treasure cell instead of the box.
	it('the mesh spans the box cell bounds [x0, x1+1] x [y0, y1+1] x [z0, z1+1]', () => {
		const { fields } = setup([kingdom('a', INTERIOR)]);
		tickAt(fields, 115, 215);
		const m = fields.meshOf('a')!;
		expect(m).toBeDefined();
		const b = bounds(m);
		expect(b.min).toEqual([100, 60, 200]);
		expect(b.max).toEqual([131, 91, 231]);
	});

	// Red on: placing a seam box at its raw x0 (490): from x = 2 the field would sit 488 blocks away while the
	// camera stands inside the kingdom. The same nearest-image rule as the primed overlay (RENDER_SPACE.renderX).
	it('a seam box is one mesh at the image nearest the camera', () => {
		const { fields, scene } = setup([kingdom('a', SEAM)]);
		tickAt(fields, 2, 115);
		const b = bounds(fields.meshOf('a')!);
		expect(b.min[0]).toBe(-22);
		expect(b.max[0]).toBe(9);
		tickAt(fields, 500, 115);
		const c = bounds(fields.meshOf('a')!);
		expect(c.min[0]).toBe(490);
		expect(c.max[0]).toBe(521);
		expect(scene.children.filter((o) => o.userData.kingdom === 'a')).toHaveLength(1);
	});

	// Red on: an unsubdivided box (6 flat quads cannot bend with the planet curve).
	it('the box is subdivided at least FIELD_SEGMENTS times per axis', () => {
		const { fields } = setup([kingdom('a', INTERIOR)]);
		tickAt(fields, 115, 215);
		const g = fields.meshOf('a')!.geometry as THREE.BoxGeometry;
		expect(FIELD_SEGMENTS).toBeGreaterThanOrEqual(16);
		expect(g.parameters.widthSegments).toBeGreaterThanOrEqual(FIELD_SEGMENTS);
		expect(g.parameters.heightSegments).toBeGreaterThanOrEqual(FIELD_SEGMENTS);
		expect(g.parameters.depthSegments).toBeGreaterThanOrEqual(FIELD_SEGMENTS);
	});

	// Red on: the default 0..1 box UVs (the grid would be one line around each face, stretched over 31 blocks).
	it('the grid repeats once per block: UVs run in blocks along each face', () => {
		const box: GeoBox = [100, 60, 200, 130, 70, 210]; // 31 x 11 x 11
		const { fields } = setup([kingdom('a', box)]);
		tickAt(fields, 115, 205);
		const g = fields.meshOf('a')!.geometry;
		const uv = g.getAttribute('uv');
		const n = g.getAttribute('normal');
		let maxU = 0;
		let maxV = 0;
		for (let i = 0; i < uv.count; i++) {
			if (n.getZ(i) !== 1) continue; // the +z face: u along x, v along y
			maxU = Math.max(maxU, uv.getX(i));
			maxV = Math.max(maxV, uv.getY(i));
		}
		expect(maxU).toBeCloseTo(31, 6);
		expect(maxV).toBeCloseTo(11, 6);
	});
});

describe('KingdomFields visibility', () => {
	// Red on: no distance cull (every kingdom in the world gets a mesh).
	it('a kingdom farther than the render distance gets no mesh; nearer, it does', () => {
		const far: GeoBox = [300, 60, 200, 330, 90, 230];
		const { fields } = setup([kingdom('a', far)]);
		tickAt(fields, 100, 215, 128); // 200 blocks to the box's west face
		expect(fields.meshOf('a')).toBeUndefined();
		tickAt(fields, 100, 215, 256);
		expect(fields.meshOf('a')).toBeDefined();
	});

	// Red on: a distance that ignores the wrap: from x = 20 the box 450..480 is 52 blocks west across the seam, not 430.
	it('the distance wraps: a box just across the seam is near', () => {
		const { fields } = setup([kingdom('a', [450, 60, 200, 480, 90, 230])]);
		tickAt(fields, 20, 215, 64);
		const m = fields.meshOf('a');
		expect(m).toBeDefined();
		expect(bounds(m!).min[0]).toBe(450 - 512);
	});

	// Red on: a distance to the box centre (from inside a big box near its face, the centre may be the far one).
	it('the distance is to the nearest point of the box: a camera inside it always sees it', () => {
		const { fields } = setup([kingdom('a', INTERIOR)]);
		tickAt(fields, 101, 201, 4);
		expect(fields.meshOf('a')).toBeDefined();
	});

	// Red on: a mesh left in the scene after kingdom-gone (the listener not wired, or not removing).
	it('a removed kingdom loses its mesh at once, and a moved one is rebuilt at its new box', () => {
		const { fields, store, scene } = setup([kingdom('a', INTERIOR), kingdom('b', [140, 60, 200, 170, 90, 230])]);
		tickAt(fields, 115, 215);
		const old = fields.meshOf('a')!;
		store.remove('a');
		expect(fields.meshOf('a')).toBeUndefined();
		expect(scene.children).not.toContain(old);
		expect(fields.meshOf('b')).toBeDefined();
		store.upsert(kingdom('b', [140, 60, 240, 170, 90, 270]));
		tickAt(fields, 115, 215);
		expect(bounds(fields.meshOf('b')!).min).toEqual([140, 60, 240]);
		expect(scene.children.filter((o) => o.userData.kingdom === 'b')).toHaveLength(1);
	});

	// Red on: dispose() leaving meshes or the listener behind.
	it('dispose removes every mesh and stops listening', () => {
		const { fields, store, scene } = setup([kingdom('a', INTERIOR)]);
		tickAt(fields, 115, 215);
		fields.dispose();
		expect(scene.children.filter((o) => o.userData.kingdom)).toHaveLength(0);
		store.upsert(kingdom('c', [100, 60, 260, 130, 90, 290]));
		expect(scene.children.filter((o) => o.userData.kingdom)).toHaveLength(0);
	});
});

describe('KingdomFields material', () => {
	// Red on: one opacity for everyone (the owner's own field would tint the whole view where he lives).
	it("the owner's field is fainter than a foreign one, with the shimmer applied", () => {
		const { fields } = setup([kingdom('me', INTERIOR), kingdom('b', [140, 60, 200, 170, 90, 230])], 'me');
		tickAt(fields, 135, 215, 128, 0); // sin(0) = 0: the shimmer factor is 0.85
		const own = fields.meshOf('me')!.material as THREE.MeshBasicMaterial;
		const foreign = fields.meshOf('b')!.material as THREE.MeshBasicMaterial;
		expect(OWN_FIELD_OPACITY).toBeLessThan(FIELD_OPACITY);
		expect(own.opacity).toBeCloseTo(OWN_FIELD_OPACITY * 0.85, 6);
		expect(foreign.opacity).toBeCloseTo(FIELD_OPACITY * 0.85, 6);
		tickAt(fields, 135, 215, 128, 700 * (Math.PI / 2)); // sin = 1: the shimmer peaks at 1
		expect(foreign.opacity).toBeCloseTo(FIELD_OPACITY, 6);
	});

	// Red on: a solid or depth-writing field (it would hide the blocks behind it), a one-sided one (invisible from
	// inside), a fogged one, or one that is not wired to the planet bend (a flat box on a curved world).
	it('is a transparent, double-sided, unfogged MeshBasicMaterial wired to the planet bend, drawn late', () => {
		const { fields } = setup([kingdom('a', INTERIOR)]);
		tickAt(fields, 115, 215);
		const m = fields.meshOf('a')!;
		const mat = m.material as THREE.MeshBasicMaterial;
		expect(mat).toBeInstanceOf(THREE.MeshBasicMaterial);
		expect(mat.transparent).toBe(true);
		expect(mat.depthWrite).toBe(false);
		expect(mat.side).toBe(THREE.DoubleSide);
		expect(mat.fog).toBe(false);
		expect(mat.map).not.toBeNull();
		expect(mat.customProgramCacheKey().endsWith('|planet')).toBe(true);
		expect(m.renderOrder).toBe(5);
		expect(mat.color.getHexString()).toBe(new THREE.Color(skinColor('chip')).getHexString());
	});

	// Red on: no warm-up (the first kingdom would compile its program on the frame it appears), a culled probe that
	// never draws, or one never removed.
	it('draws a probe at creation and removes it after the warm ticks', () => {
		const { fields, scene } = setup([]);
		const probes = () => scene.children.filter((o) => o.userData.probe);
		expect(probes()).toHaveLength(1);
		expect(probes()[0].frustumCulled).toBe(false);
		for (let i = 0; i < 29; i++) tickAt(fields, 0, 0);
		expect(probes()).toHaveLength(1);
		tickAt(fields, 0, 0);
		expect(probes()).toHaveLength(0);
	});
});
