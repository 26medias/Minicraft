import * as THREE from 'three';
import { skinColor } from '../../data/skins.data';
import { boxCentreX, boxSpanX, type GeoBox } from '../../net/geotag-box';
import type { KingdomStore } from '../../net/kingdoms';
import type { Kingdom } from '../../net/protocol';
import { nearImageX } from '../world/coords';
import { wirePlanet } from './planet-bend';
import { RENDER_SPACE } from './render-space';

/** A foreign kingdom's field opacity (kingdoms spec §6.5), before the shimmer. */
export const FIELD_OPACITY = 0.12;
/** Your own kingdom's: you live there, so it must not tint your whole view. */
export const OWN_FIELD_OPACITY = 0.05;
/** Subdivisions per axis, so the box bends with the planet curve (a 31-block face is ~2 blocks per quad). */
export const FIELD_SEGMENTS = 16;
/** The shimmer: opacity × (0.85 + 0.15 · sin(t / SHIMMER_MS)). */
const SHIMMER_MS = 700;
/** The grid tile: one per block, a bright 1-px line on two edges (the neighbours supply the other two). */
const GRID_PX = 16;
/** A mesh is dropped only this far past the render distance, so one at the edge is not rebuilt every frame. */
const KEEP_MARGIN = 16;
const WARM_TICKS = 30;
const RENDER_ORDER = 5;

type Field = { k: Kingdom; mesh: THREE.Mesh; geometry: THREE.BoxGeometry; material: THREE.MeshBasicMaterial };

/** The grid texture: a lighter line on a dimmer, opaque tile, tinted by each kingdom's colour (the material's). */
function gridTexture(): THREE.DataTexture {
	const data = new Uint8Array(GRID_PX * GRID_PX * 4);
	for (let y = 0; y < GRID_PX; y++) {
		for (let x = 0; x < GRID_PX; x++) {
			const o = (y * GRID_PX + x) * 4;
			const v = x === 0 || y === 0 ? 255 : 150;
			data[o] = v;
			data[o + 1] = v;
			data[o + 2] = v;
			data[o + 3] = 255;
		}
	}
	const t = new THREE.DataTexture(data, GRID_PX, GRID_PX, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	// Mipmaps fade the lines out with distance instead of letting them shimmer as moiré.
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.needsUpdate = true;
	return t;
}

/**
 * A subdivided box of `sx × sy × sz` blocks, centred on the origin, whose UVs run in blocks along each face, so the
 * repeating grid tile draws one cell per block on every face whatever the box's size (a clamped box is not a cube).
 */
function fieldGeometry(sx: number, sy: number, sz: number): THREE.BoxGeometry {
	const g = new THREE.BoxGeometry(sx, sy, sz, FIELD_SEGMENTS, FIELD_SEGMENTS, FIELD_SEGMENTS);
	const pos = g.getAttribute('position');
	const nrm = g.getAttribute('normal');
	const uv = g.getAttribute('uv');
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i) + sx / 2;
		const y = pos.getY(i) + sy / 2;
		const z = pos.getZ(i) + sz / 2;
		if (nrm.getX(i) !== 0) uv.setXY(i, z, y);
		else if (nrm.getY(i) !== 0) uv.setXY(i, x, z);
		else uv.setXY(i, x, y);
	}
	uv.needsUpdate = true;
	return g;
}

/**
 * The kingdom force fields (kingdoms spec §6.5): one see-through, walk-through box per kingdom within the render
 * distance, in its owner's colour with a faint block grid and a slow shimmer. It stays a `MeshBasicMaterial` so the
 * planet bend patches it (`planet-bend.ts`); it is not solid and touches neither lighting nor the minimap.
 *
 * It follows the store through `addListener` (a removed or moved kingdom loses its mesh at once) and `tick`, which
 * main.ts calls once per frame: it adds the kingdoms that came within `maxDist`, drops the ones that left it, and
 * keeps every mesh at its image nearest the camera (`RENDER_SPACE`, as the primed-TNT overlay does).
 */
export class KingdomFields {
	private readonly fields = new Map<string, Field>();
	private readonly grid = gridTexture();
	private readonly unsubscribe: () => void;
	private probe: { mesh: THREE.Mesh; geometry: THREE.BoxGeometry; material: THREE.MeshBasicMaterial } | null;
	private probeTicks = WARM_TICKS;
	/** The last camera (x, z) and render distance, or null before the first tick. */
	private view: { x: number; z: number; dist: number } | null = null;

	constructor(
		private readonly scene: THREE.Scene,
		private readonly store: KingdomStore,
		private readonly isMine: (k: Kingdom) => boolean,
	) {
		this.unsubscribe = store.addListener(() => this.sync());
		// Warm the program now, not on the frame the first kingdom comes into view (as PrimedOverlay.warm): every
		// field material shares this one's program (same parameters, same planet cache key).
		const geometry = new THREE.BoxGeometry(1, 1, 1);
		const material = this.material('#ffffff');
		const mesh = new THREE.Mesh(geometry, material);
		mesh.position.set(0, -1000, 0);
		mesh.frustumCulled = false;
		mesh.userData.probe = true;
		scene.add(mesh);
		this.probe = { mesh, geometry, material };
	}

	/**
	 * Once per frame. (camX, camZ) is the camera (its render x or its game x: the distance picks the nearest image
	 * either way), `timeMs` drives the shimmer, and `maxDist` is the render distance in blocks.
	 */
	tick(camX: number, _camY: number, camZ: number, timeMs: number, maxDist: number): void {
		if (this.probe && --this.probeTicks <= 0) {
			this.scene.remove(this.probe.mesh);
			this.probe.geometry.dispose();
			this.probe.material.dispose();
			this.probe = null;
		}
		this.view = { x: camX, z: camZ, dist: maxDist };
		this.sync();
		const shimmer = 0.85 + 0.15 * Math.sin(timeMs / SHIMMER_MS);
		for (const f of this.fields.values()) {
			f.mesh.position.x = RENDER_SPACE.renderX(f.mesh.userData.x as number);
			f.material.opacity = (this.isMine(f.k) ? OWN_FIELD_OPACITY : FIELD_OPACITY) * shimmer;
		}
	}

	/** Tests: the mesh of `owner`'s kingdom, if it is drawn. */
	meshOf(owner: string): THREE.Mesh | undefined {
		return this.fields.get(owner)?.mesh;
	}

	dispose(): void {
		this.unsubscribe();
		for (const owner of [...this.fields.keys()]) this.drop(owner);
		if (this.probe) {
			this.scene.remove(this.probe.mesh);
			this.probe.geometry.dispose();
			this.probe.material.dispose();
			this.probe = null;
		}
		this.grid.dispose();
		this.view = null;
	}

	/** Brings the meshes in line with the store and the last camera: stale (moved, gone) ones out, near ones in. */
	private sync(): void {
		const current = new Map<string, Kingdom>();
		for (const k of this.store.all()) current.set(k.owner, k);
		for (const [owner, f] of this.fields) if (current.get(owner) !== f.k) this.drop(owner);
		const v = this.view;
		if (!v) return;
		for (const k of current.values()) {
			const d = this.distance(k.box, v.x, v.z);
			if (this.fields.has(k.owner)) {
				if (d > v.dist + KEEP_MARGIN) this.drop(k.owner);
			} else if (d <= v.dist) {
				this.add(k);
			}
		}
	}

	/** The horizontal distance from (x, z) to the nearest cell bound of the box, wrap-aware (0 inside it). */
	private distance(box: GeoBox, x: number, z: number): number {
		const span = boxSpanX(box);
		const x0 = nearImageX(boxCentreX(box), x, RENDER_SPACE.wraps) - span / 2;
		const dx = Math.max(x0 - x, 0, x - (x0 + span));
		const dz = Math.max(box[2] - z, 0, z - (box[5] + 1));
		return Math.hypot(dx, dz);
	}

	private material(color: string): THREE.MeshBasicMaterial {
		const m = new THREE.MeshBasicMaterial({
			color,
			map: this.grid,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			fog: false,
			opacity: FIELD_OPACITY,
		});
		wirePlanet(m, { squash: true });
		return m;
	}

	private add(k: Kingdom): void {
		const [, y0, z0, , y1, z1] = k.box;
		const sx = boxSpanX(k.box);
		const sy = y1 - y0 + 1;
		const sz = z1 - z0 + 1;
		const geometry = fieldGeometry(sx, sy, sz);
		const material = this.material(skinColor(k.skin));
		const mesh = new THREE.Mesh(geometry, material);
		const cx = boxCentreX(k.box);
		mesh.userData.x = cx;
		mesh.userData.kingdom = k.owner;
		mesh.position.set(RENDER_SPACE.renderX(cx), y0 + sy / 2, z0 + sz / 2);
		mesh.renderOrder = RENDER_ORDER;
		mesh.frustumCulled = false; // bent away from its unbent bounds on a planet; a handful of draws at most
		this.scene.add(mesh);
		this.fields.set(k.owner, { k, mesh, geometry, material });
	}

	private drop(owner: string): void {
		const f = this.fields.get(owner);
		if (!f) return;
		this.scene.remove(f.mesh);
		f.geometry.dispose();
		f.material.dispose();
		this.fields.delete(owner);
	}
}
