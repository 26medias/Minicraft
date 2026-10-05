import * as THREE from 'three';
import type { Chunk } from '../world/chunk';
import type { ChunkOverlay } from '../world/overlay';
import { buildEstimate, emptyMap, patchChunk, raiseCell, type WorldMapData } from '../world/world-map';
import { columnFor } from '../world/v3/columns';
import type { MapJob, MapReply } from '../world/world-map.worker';
import { FLATTEN_FROM, FLATTEN_TO, SEA_Y } from '../world/planet-view';
import { buildTile, selectTiles, type TileGeometry, type TilePick } from './far-land-tiles';
import { wirePlanet } from './planet-bend';
import { CLOUD_SHADOW_GLSL, CLOUD_UNIFORMS } from './clouds';
import { gradeFragment } from './sky';

/** Regions group 4 × 4 tiles into one mesh (≈ 60 draw calls for the whole disc). */
const REGION = 4;
/** Region rebuilds per frame: the newly mounted/unmounted area first, then the rest. */
const REBUILDS_PER_FRAME = 4;

type Region = { mesh: THREE.Mesh; sig: string };

/** What a world already holds when it starts: solo's saved edited chunks, multiplayer's overlay cells [x, y, z, id]. */
export type FarLandEdits = { chunks?: Iterable<Chunk>; cells?: Array<[number, number, number, number]> };

/** Every edited cell of a multiplayer overlay, [x, y, z, id] (main passes these to setPlanetWorld). */
export function overlayEditCells(o: ChunkOverlay | null): Array<[number, number, number, number]> {
	const out: Array<[number, number, number, number]> = [];
	if (!o) return out;
	for (let cx = 0; cx < 32; cx++) for (let cz = 0; cz < 32; cz++) {
		for (const [x, y, z] of o.cellsIn(cx, cz)) out.push([x, y, z, o.get(x, y, z)![0]]);
	}
	return out;
}

/**
 * Far land (spec §C3): the world beyond the meshed chunks, built from the world map as blocky column tops with
 * skirts, bent with the terrain, flattened to the sea top toward the disc edge (so the edge stays behind the limb),
 * with cloud shadows. Never drawn under a mounted chunk. Built only on wrap worlds; invisible while the fog is inside
 * the mesh ring (ground level), so walking pays nothing.
 */
export class FarLand {
	readonly group = new THREE.Group();
	readonly material: THREE.MeshBasicMaterial;
	private map: WorldMapData = emptyMap();
	private table: Uint8Array = new Uint8Array(0);
	private ready = false;
	private active = false;
	/** Tiles patched from real chunks: the estimate never overwrites them. */
	private patched = new Uint8Array(32 * 32);
	private token = 0;
	private mapVersion = 0;
	private tileCache = new Map<string, TileGeometry>();
	private regions = new Map<string, Region>();
	private lastKey = '';
	private worker: Worker | null = null;
	private last = { tiles: 0, iceTiles: 0, triangles: 0 };
	/** More dirty regions than one frame rebuilds: the next update carries on even if nothing moved. */
	private pending = false;
	/** Multiplayer overlay cells [x, y, z, id] the world started with (re-applied when the estimate arrives). */
	private raised: Array<[number, number, number, number]> = [];
	private readonly seaColor = { value: new THREE.Color(0.1, 0.25, 0.6) };

	/** `makeWorker` null builds the estimate on this thread (tests, or no Worker). */
	constructor(private readonly makeWorker: (() => Worker) | null) {
		this.material = new THREE.MeshBasicMaterial({ vertexColors: true });
		this.material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, CLOUD_UNIFORMS);
			shader.vertexShader = shader.vertexShader
				.replace('#include <common>', '#include <common>\nvarying vec3 vCloudPos;\nvarying float vFlat;')
				.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
	{
		vec3 fw = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
		vFlat = smoothstep( ${FLATTEN_FROM.toFixed(1)}, ${FLATTEN_TO.toFixed(1)}, length( fw.xz - cameraPosition.xz ) );
		transformed.y = mix( transformed.y, ${(SEA_Y + 1).toFixed(1)}, vFlat );
		vCloudPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	}`);
			shader.fragmentShader = gradeFragment(shader.fragmentShader
				.replace('#include <common>', `#include <common>\nvarying vec3 vCloudPos;\nvarying float vFlat;\nuniform vec3 uSeaColor;\n${CLOUD_SHADOW_GLSL}`)
				.replace('#include <color_fragment>', 'diffuseColor.rgb *= mix( vColor, uSeaColor, vFlat ) * ( 1.0 - 0.6 * cloudShadow( vCloudPos ) );'));
			shader.uniforms.uSeaColor = this.seaColor;
		};
		this.material.customProgramCacheKey = () => 'far-land';
		wirePlanet(this.material, { squash: true });
		this.group.visible = false;
	}

	/** The far-flattened rim takes the water's colour (the renderer passes the atlas table's water entry, sRGB bytes). */
	setSeaColor(rgbSrgb: [number, number, number]): void {
		this.seaColor.value.setRGB(rgbSrgb[0] / 255, rgbSrgb[1] / 255, rgbSrgb[2] / 255, THREE.SRGBColorSpace);
	}

	/**
	 * A new world: a wrap world's seed and generator, or null (nothing drawn). `table`: buildColorTable's per-id colours.
	 * `edits`: what the world already holds, drawn at once and kept when the estimate arrives, so Noah's builds from
	 * earlier sessions (and a friend's, in multiplayer) show from orbit without being visited first (gate-2 kid B1).
	 */
	setWorld(w: { seed: number; gen: 3 | 4 } | null, table: Uint8Array, edits: FarLandEdits = {}): void {
		this.clearRegions();
		this.tileCache.clear();
		this.map = emptyMap();
		this.patched.fill(0);
		this.raised = [];
		this.ready = false;
		this.active = w !== null;
		this.table = table;
		this.lastKey = '';
		const token = ++this.token;
		if (!w) return;
		for (const c of edits.chunks ?? []) this.patch(c);
		this.raised = edits.cells ?? [];
		this.raise();
		if (this.makeWorker) {
			this.worker ??= this.makeWorker();
			this.worker.onmessage = (e: MessageEvent<MapReply>) => {
				if (e.data.token !== this.token) return; // a later world superseded it
				this.adoptEstimate(e.data.rgba);
			};
			this.worker.postMessage({ token, seed: w.seed, gen: w.gen, table: table.slice() } satisfies MapJob);
		} else {
			this.adoptEstimate(buildEstimate(w.seed, table, (s, x, z) => columnFor(w.gen, s, x, z)).rgba);
		}
	}

	/** The estimate arrived: keep every tile already patched from a real chunk. */
	private adoptEstimate(rgba: Uint8Array): void {
		for (let cz = 0; cz < 32; cz++) for (let cx = 0; cx < 32; cx++) {
			if (this.patched[cx * 32 + cz]) continue;
			for (let lz = 0; lz < 16; lz++) {
				const o = ((cz * 16 + lz) * 512 + cx * 16) * 4;
				this.map.rgba.set(rgba.subarray(o, o + 64), o);
			}
			this.map.rev[cx * 32 + cz]++;
		}
		this.raise();
		this.ready = true;
		this.mapVersion++;
	}

	/** Multiplayer overlay cells over every tile not patched from a real chunk (the real chunk already has them). */
	private raise(): void {
		for (const [x, y, z, id] of this.raised) {
			if (this.patched[(x >> 4) * 32 + (z >> 4)]) continue;
			if (raiseCell(this.map, x, y, z, id, this.table)) this.mapVersion++;
		}
	}

	/** Test seam: the world map as drawn. */
	get mapData(): WorldMapData {
		return this.map;
	}

	/**
	 * A multiplayer edit at (x, y, z) (canonical x), heard when it is queued, loaded chunk or not. A tile patched from a
	 * real chunk is skipped (that chunk re-patches itself when it is re-meshed). On an estimated tile a placed block at
	 * or above the column's top raises it, so a friend's build far away shows on the globe at once; the cell is kept
	 * so a later estimate cannot overwrite it. Digging cannot lower an estimate (the block below is unknown until the
	 * real chunk loads), so a removal waits for the chunk.
	 */
	editCell(x: number, y: number, z: number, id: number): void {
		if (!this.active || this.patched[(x >> 4) * 32 + (z >> 4)]) return;
		this.raised.push([x, y, z, id]);
		if (raiseCell(this.map, x, y, z, id, this.table)) this.mapVersion++;
	}

	/** A chunk was (re)meshed: its real tops replace the estimate. */
	patch(chunk: Chunk): void {
		if (!this.active) return;
		this.patched[chunk.cx * 32 + chunk.cz] = 1;
		if (patchChunk(this.map, chunk, this.table)) this.mapVersion++;
	}

	/**
	 * Once per frame. `cam` is the render-space camera; `isMounted(cx * 32 + cz)` says a real chunk mesh is there.
	 * Rebuilds at most REBUILDS_PER_FRAME regions, nearest first.
	 */
	update(cam: THREE.Vector3, isMounted: (i: number) => boolean, mountedVersion: number, visible: boolean, iceOn = true): void {
		if (!this.active) { this.group.visible = false; return; }
		// The ice shelf beyond the z walls is drawn at every height (walking at z = 2 he sees the ice edge, spec §C3)
		// while "See far away" is on (`iceOn`); the land only when the fog opens up (`visible`) and the map exists.
		const land = visible && this.ready;
		const key = `${land ? 1 : 0},${iceOn ? 1 : 0},${Math.floor(cam.x / 4)},${Math.floor(cam.z / 4)},${Math.floor(cam.y / 8)},${mountedVersion},${this.mapVersion}`;
		if (key === this.lastKey && !this.pending) return;
		this.lastKey = key;
		let picks = selectTiles(cam.x, cam.y, cam.z, isMounted);
		if (!iceOn) picks = []; // the switch is off: nothing at all, whatever `visible` says
		else if (!land) picks = picks.filter((p) => p.tz < 0 || p.tz >= 32);
		this.group.visible = picks.length > 0;
		const byRegion = new Map<string, TilePick[]>();
		for (const p of picks) {
			const rk = `${Math.floor(p.ox / (16 * REGION))},${Math.floor(p.tz / REGION)}`;
			let list = byRegion.get(rk);
			if (!list) byRegion.set(rk, (list = []));
			list.push(p);
		}
		for (const [rk, r] of this.regions) if (!byRegion.has(rk)) { this.disposeRegion(r); this.regions.delete(rk); }
		const dirty: { rk: string; list: TilePick[]; sig: string; dist: number }[] = [];
		for (const [rk, list] of byRegion) {
			const sig = list.map((p) => `${p.tx},${p.tz},${p.ox},${p.step},${this.revOf(p)}`).join('|');
			if (this.regions.get(rk)?.sig === sig) continue;
			const p0 = list[0];
			dirty.push({ rk, list, sig, dist: Math.hypot(p0.ox - cam.x, p0.tz * 16 - cam.z) });
		}
		dirty.sort((a, b) => a.dist - b.dist);
		for (const d of dirty.slice(0, REBUILDS_PER_FRAME)) this.buildRegion(d.rk, d.list, d.sig);
		this.pending = dirty.length > REBUILDS_PER_FRAME;
		this.last = {
			tiles: picks.length,
			iceTiles: picks.filter((p) => p.tz < 0 || p.tz >= 32).length,
			triangles: [...this.regions.values()].reduce((n, r) => n + (r.mesh.geometry.index?.count ?? 0) / 3, 0),
		};
	}

	stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean } {
		return { ...this.last, ready: this.ready };
	}

	private revOf(p: TilePick): number {
		return p.tz >= 0 && p.tz < 32 ? this.map.rev[p.tx * 32 + p.tz] : 0;
	}

	private tile(p: TilePick): TileGeometry {
		const k = `${p.tx},${p.tz},${p.step},${this.revOf(p)}`;
		let g = this.tileCache.get(k);
		if (!g) {
			if (this.tileCache.size > 4000) this.tileCache.clear();
			this.tileCache.set(k, (g = buildTile(this.map, p.tx, p.tz, p.step)));
		}
		return g;
	}

	private buildRegion(rk: string, list: TilePick[], sig: string): void {
		const parts = list.map((p) => ({ p, g: this.tile(p) }));
		let nv = 0, ni = 0;
		for (const { g } of parts) { nv += g.positions.length; ni += g.indices.length; }
		const pos = new Float32Array(nv), col = new Float32Array(nv), idx = new Uint32Array(ni);
		let vo = 0, io = 0;
		for (const { p, g } of parts) {
			const base = vo / 3;
			for (let i = 0; i < g.positions.length; i += 3) {
				pos[vo + i] = g.positions[i] + p.ox;
				pos[vo + i + 1] = g.positions[i + 1];
				pos[vo + i + 2] = g.positions[i + 2] + p.tz * 16;
			}
			col.set(g.colors, vo);
			for (let i = 0; i < g.indices.length; i++) idx[io + i] = g.indices[i] + base;
			vo += g.positions.length;
			io += g.indices.length;
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
		geo.setIndex(new THREE.BufferAttribute(idx, 1));
		const old = this.regions.get(rk);
		if (old) { old.mesh.geometry.dispose(); old.mesh.geometry = geo; old.sig = sig; return; }
		const mesh = new THREE.Mesh(geo, this.material);
		mesh.frustumCulled = false; // bent far from its unbent bounds; ~60 draws at most
		this.group.add(mesh);
		this.regions.set(rk, { mesh, sig });
	}

	private disposeRegion(r: Region): void {
		this.group.remove(r.mesh);
		r.mesh.geometry.dispose();
	}

	private clearRegions(): void {
		for (const r of this.regions.values()) this.disposeRegion(r);
		this.regions.clear();
	}
}
