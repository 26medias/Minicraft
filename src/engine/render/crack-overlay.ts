import * as THREE from 'three';
import { CRACK_STAGES } from '../../game/crack';
import { RENDER_SPACE } from './render-space';
import { wirePlanet } from './planet-bend';

/** Mod cracks live under `mod:<pack>:<key>`: the host owns them, so `retain` (the remote-miner sweep) never drops them. */
export const MOD_CRACK_PREFIX = 'mod:';

/** Slightly larger than a voxel so the cracks sit on every face without z-fighting. */
const CRACK_SCALE = 1.004;

// Mojang's destroy_stage_0..9 (src/assets/blocks), loaded as their own small textures: they are
// overlays, not block faces, so they stay out of the atlas.
const STAGE_URLS = import.meta.glob('../../assets/blocks/destroy_stage_*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

function stageUrl(i: number): string | undefined {
	for (const [path, url] of Object.entries(STAGE_URLS)) if (path.endsWith(`destroy_stage_${i}.png`)) return url;
	return undefined;
}

/**
 * The cracks drawn over blocks being mined (local player and friends). One mesh per key
 * ('local', 'p:<id>'), moved and re-textured in place; set() is called every frame.
 */
export class CrackOverlay {
	private geometry = new THREE.BoxGeometry(CRACK_SCALE, CRACK_SCALE, CRACK_SCALE);
	private materials: THREE.MeshBasicMaterial[] = [];
	private meshes = new Map<string, THREE.Mesh>();

	/** `load` is injectable because tests have no DOM for THREE.TextureLoader. */
	constructor(
		private scene: THREE.Scene,
		load: (url: string) => THREE.Texture = (url) => new THREE.TextureLoader().load(url),
	) {
		for (let i = 0; i < CRACK_STAGES; i++) {
			const url = stageUrl(i);
			const map = url ? load(url) : null;
			if (map) {
				map.magFilter = THREE.NearestFilter;
				map.minFilter = THREE.NearestFilter;
				map.colorSpace = THREE.SRGBColorSpace;
			}
			this.materials.push(new THREE.MeshBasicMaterial({
				map,
				transparent: true,
				depthWrite: false,
				polygonOffset: true,
				polygonOffsetFactor: -1,
				polygonOffsetUnits: -1,
			}));
			wirePlanet(this.materials[this.materials.length - 1], { squash: true });
		}
	}

	set(key: string, x: number, y: number, z: number, stage: number): void {
		const s = Math.min(CRACK_STAGES - 1, Math.max(0, stage | 0));
		let mesh = this.meshes.get(key);
		if (!mesh) {
			mesh = new THREE.Mesh(this.geometry, this.materials[s]);
			this.scene.add(mesh);
			this.meshes.set(key, mesh);
		}
		mesh.material = this.materials[s];
		mesh.position.set(RENDER_SPACE.renderX(x + 0.5), y + 0.5, z + 0.5);
	}

	clear(key: string): void {
		const mesh = this.meshes.get(key);
		if (!mesh) return;
		this.scene.remove(mesh);
		this.meshes.delete(key);
	}

	/**
	 * An area tool's cracks: one mesh per cell, keyed `${key}#0..cells.length-1`. A later call with
	 * fewer cells than before drops the group's leftover meshes above the new count (mining-info's
	 * cells can shrink frame to frame as the aim moves along the area's held zone).
	 */
	setGroup(key: string, cells: ReadonlyArray<{ x: number; y: number; z: number }>, stage: number): void {
		cells.forEach((c, i) => this.set(`${key}#${i}`, c.x, c.y, c.z, stage));
		const prefix = `${key}#`;
		for (const k of [...this.meshes.keys()]) {
			if (!k.startsWith(prefix)) continue;
			if (Number(k.slice(prefix.length)) >= cells.length) this.clear(k);
		}
	}

	/** Remove every `${key}#*` mesh of a group set by setGroup. */
	clearGroup(key: string): void {
		const prefix = `${key}#`;
		for (const k of [...this.meshes.keys()]) if (k.startsWith(prefix)) this.clear(k);
	}

	/** Remove every mesh whose key starts with `prefix` (a pack's `mod:<pack>:`, on pack-off and dispose), groups included. */
	clearPrefix(prefix: string): void {
		for (const k of [...this.meshes.keys()]) if (k.startsWith(prefix)) this.clear(k);
	}

	/**
	 * Remove every key not in `keep` (the remote miners who stopped since last frame). A group mesh
	 * (`${group}#i`) is kept when `keep` has either the mesh's own key or its group — so `keep` can
	 * hold just `'local'` and every `local#i` mesh of the group survives. Keys under `mod:` are never touched: a pack's
	 * cracks are cleared by the host (`clearPrefix`), not by the miners' sweep.
	 */
	retain(keep: ReadonlySet<string>): void {
		for (const key of [...this.meshes.keys()]) {
			if (key.startsWith(MOD_CRACK_PREFIX)) continue;
			const hash = key.indexOf('#');
			const group = hash === -1 ? key : key.slice(0, hash);
			if (!keep.has(key) && !keep.has(group)) this.clear(key);
		}
	}

	keys(): string[] {
		return [...this.meshes.keys()];
	}
}
