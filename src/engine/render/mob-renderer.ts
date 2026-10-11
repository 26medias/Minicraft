import * as THREE from 'three';
import type { MobBox, MobBoxRole, MobModelDef } from '../../mods/types';
import { nearImageX, wrapX } from '../world/coords';
import { wirePlanet } from './planet-bend';
import { packModel, mobTexture, type PackedModel } from './mob-skin';
import { faceRects } from './skin-uv';
import { newMobAnim, stepMobAnim, limbAngle, bodyBob, type MobAnim } from './mob-anim';

/**
 * Drawn mobs (siege spec §4, "Engine parts"). Rules code decides where a mob is; this class only draws a pose.
 * It does not use RemotePlayers, SkinTextures or SKINS.
 *
 * Model space: units of 1/16 block times `scale`, the origin on the ground under the mob, +y up, the mob looks
 * at -z (yaw 0; yaw = atan2(-dx, -dz)), its right is +x. A box's `pos` is the BOTTOM CENTRE of the box (so a box on the ground has pos y 0 and every number stays whole). A limb (armL, armR, legL,
 * legR, leg0..leg5) turns about its `pivot`, which defaults to the top centre of the box; `pivot` is ignored by
 * every other role. `body` and `head` dip a little while the mob walks; `static` never moves.
 *
 * Cost: one mesh per box; one shared geometry per distinct (size, texture rect); one texture and TWO prebuilt
 * planet-wired materials per model (normal, hurt). A hurt flash swaps `mesh.material`. Never clone a material:
 * a clone drops onBeforeCompile and costs a second shader program.
 *
 * Owner colour (siege spec C section 8): spawn() may take a `#rrggbb` tint. The mob then uses a VARIANT of its model, built on
 * demand for (model, colour), at most MAX_TINTS per model. A variant is its own runtime texture (a copy of the model texture
 * with a band of the exact colour on the body box) and its own two materials from the same factory as the plain ones. It never
 * clones, so the shader program is shared. A fifth colour, or a bad tint, draws plain.
 *
 * Time: the renderer has its own game clock, which advances only in update() calls that are not paused. Each
 * move() starts from the pose drawn now and runs MOVE_MS, so a late rules tick only slows a mob for a frame.
 */

export const MOB_BOX_CAP = 260;
/** A move runs this long on the game clock (one rules tick). */
export const MOVE_MS = 100;
export const HURT_MS = 200;
/** A move longer than this (blocks) is a jump: the mob is put there, not slid. */
export const SNAP_BLOCKS = 8;
export const WARM_TICKS = 30;
/** The most colour variants one model builds. */
export const MAX_TINTS = 4;
const TINT_RE = /^#[0-9a-f]{6}$/;
/** A pop (the mob is beaten) throws this many specks (the default puff is 8): two pops together still fit the particle cap (PUFF_MAX 24) in part, and the cap trims the rest. */
export const POP_SPECKS = 16;
/** A pop is the mob colour moved this far toward white: a light, happy puff that reads on dark grass. */
export const POP_WHITE = 0.75;
const WARM_Y = -1000;

export type MobRendererOptions = {
	/** A smoke puff at a game-space point (x canonical; the particle system draws it at its nearest image); `n` specks, the system caps it. */
	puff(x: number, y: number, z: number, color?: number, n?: number): void;
	/** The world wraps east-west: x = 511 is next to x = 0. */
	wraps: boolean;
};

type Pose = { x: number; y: number; z: number; yaw: number };

/** One look of a model: the plain one (tint null) or one owner colour. */
type Variant = {
	tint: string | null;
	map: THREE.DataTexture;
	hurtMap: THREE.DataTexture | null;
	normal: THREE.MeshBasicMaterial;
	/** The same object as `normal` when the model has no hurt texture (every box static). */
	hurt: THREE.MeshBasicMaterial;
};

type Part = { role: MobBoxRole; mesh: THREE.Mesh; pivot: THREE.Object3D | null; baseY: number };

type ModelRes = {
	def: MobModelDef;
	packed: PackedModel;
	geometries: THREE.BoxGeometry[];
	boxGeo: THREE.BoxGeometry[];
	map: THREE.DataTexture;
	hurtMap: THREE.DataTexture | null;
	normal: THREE.MeshBasicMaterial;
	/** The same object as `normal` when the model has no hurt texture (every box static). */
	hurt: THREE.MeshBasicMaterial;
	/** The plain look, as a Variant (the same textures and materials as above). */
	plain: Variant;
	/** The colour variants by lowercase `#rrggbb`, in build order. */
	tinted: Map<string, Variant>;
	/** The materials of every variant came from this factory. */
	make: (m: THREE.DataTexture) => THREE.MeshBasicMaterial;
	/** Height of the top of the highest box, blocks (the puff rises from the middle). */
	height: number;
	color: number;
};

type Entity = {
	model: ModelRes;
	variant: Variant;
	group: THREE.Group;
	parts: Part[];
	from: Pose;
	to: Pose;
	t0: number;
	hurtUntil: number;
	hurting: boolean;
	anim: MobAnim;
	lastX: number;
	lastZ: number;
};

const LIMB_ROLES: ReadonlySet<MobBoxRole> = new Set<MobBoxRole>(['armL', 'armR', 'legL', 'legR', 'leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5']);

function lerpAngle(a: number, b: number, f: number): number {
	let d = (b - a) % (2 * Math.PI);
	if (d > Math.PI) d -= 2 * Math.PI;
	else if (d < -Math.PI) d += 2 * Math.PI;
	return a + d * f;
}

/** The colour of a pop: `color` moved POP_WHITE of the way to white. */
export function popColor(color: number): number {
	const w = (v: number): number => Math.round(v + (255 - v) * POP_WHITE);
	return (w((color >> 16) & 255) << 16) | (w((color >> 8) & 255) << 8) | w(color & 255);
}

/**
 * Paints the owner band into a copy of a model texture. The band sits on the BODY box (the first box when the model has none, and
 * then on the whole box): the rows from 40 to 60 percent of the height of each of the four side faces. A flat box has one texel,
 * so there the band is that texel. The colour is exact (the material is unlit), never a product with the body colour.
 */
function paintBand(m: ModelRes, data: Uint8Array, rgb: readonly [number, number, number]): void {
	const W = m.packed.width;
	const put = (x: number, y: number): void => {
		const k = (y * W + x) * 4;
		data[k] = rgb[0]; data[k + 1] = rgb[1]; data[k + 2] = rgb[2]; data[k + 3] = 255;
	};
	const bodyAt = m.def.boxes.findIndex((b) => b.role === 'body');
	const i = bodyAt >= 0 ? bodyAt : 0;
	if (i >= m.def.boxes.length) return;
	const rect = m.packed.rects[m.packed.rectOf[i]];
	if (m.packed.flat[m.packed.rectOf[i]]) { put(rect.x, rect.y); return; }
	if (bodyAt < 0) {
		for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) put(x, y);
		return;
	}
	const [w, h, d] = m.def.boxes[i].size;
	const f = faceRects(rect.x, rect.y, w, h, d);
	for (const face of [f.front, f.back, f.left, f.right]) {
		const y0 = Math.floor(0.4 * face.h);
		const y1 = Math.max(y0 + 1, Math.ceil(0.6 * face.h));
		for (let y = face.y + y0; y < face.y + y1; y++) for (let x = face.x; x < face.x + face.w; x++) put(x, y);
	}
}

export class MobRenderer {
	private readonly models = new Map<string, ModelRes>();
	private readonly entities = new Map<number, Entity>();
	private nextId = 1;
	private boxes = 0;
	private clock = 0;
	private probes: THREE.Mesh[] = [];
	private probeTicks = 0;
	private readonly tmp: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
	private disposed = false;

	constructor(private readonly scene: THREE.Scene, private readonly opts: MobRendererOptions) {}

	/** Packs, textures and wires one model. A name that is already registered is ignored (the pack data does not change in a session). */
	registerModel(def: MobModelDef): void {
		if (this.disposed || this.models.has(def.name)) return;
		const packed = packModel(def.boxes);
		const map = mobTexture(packed.data, packed.width, packed.height);
		const hurtMap = packed.hurtData ? mobTexture(packed.hurtData, packed.width, packed.height) : null;
		const make = (m: THREE.DataTexture): THREE.MeshBasicMaterial => {
			const mat = new THREE.MeshBasicMaterial({ map: m, fog: def.fog !== false });
			wirePlanet(mat, { squash: true });
			return mat;
		};
		const normal = make(map);
		const hurt = hurtMap ? make(hurtMap) : normal;
		const k = def.scale / 16;
		const byKey = new Map<string, THREE.BoxGeometry>();
		const boxGeo = def.boxes.map((b, i) => {
			const key = `${b.size.join('x')}@${packed.rectOf[i]}`;
			let g = byKey.get(key);
			if (!g) {
				g = new THREE.BoxGeometry(b.size[0] * k, b.size[1] * k, b.size[2] * k);
				g.setAttribute('uv', new THREE.BufferAttribute(packed.uvs[i].slice(), 2));
				byKey.set(key, g);
			}
			return g;
		});
		const body = def.boxes.find((b) => b.role === 'body') ?? def.boxes[0];
		this.models.set(def.name, {
			def, packed, geometries: [...byKey.values()], boxGeo, map, hurtMap, normal, hurt, make,
			plain: { tint: null, map, hurtMap, normal, hurt }, tinted: new Map(),
			height: def.boxes.reduce((m, b) => Math.max(m, (b.pos[1] + b.size[1]) * k), 0),
			color: body ? body.color : 0xffffff,
		});
	}

	/** Returns the entity id, or -1 over the box cap (or for an unknown model). `tint` is the owner colour, `#rrggbb`. */
	spawn(model: string, x: number, y: number, z: number, yaw: number, tint?: string): number {
		const m = this.models.get(model);
		if (!m || this.disposed) return -1;
		if (this.boxes + m.def.boxes.length > MOB_BOX_CAP) return -1;
		const variant = this.variantFor(m, tint);
		const id = this.nextId++;
		const group = new THREE.Group();
		group.name = `mob-${model}-${id}`;
		const k = m.def.scale / 16;
		const parts: Part[] = m.def.boxes.map((b, i) => this.buildPart(group, m, variant, b, i, k));
		const at = this.canon(x);
		const pose: Pose = { x: at, y, z, yaw };
		const e: Entity = {
			model: m, variant, group, parts, from: pose, to: { ...pose }, t0: this.clock - MOVE_MS,
			hurtUntil: -1, hurting: false, anim: newMobAnim(), lastX: at, lastZ: z,
		};
		this.entities.set(id, e);
		this.boxes += m.def.boxes.length;
		this.place(e, e.to, (v) => v);
		this.scene.add(group);
		return id;
	}

	/** The pose at the end of this tick; the mob is drawn there 100 ms of game clock from now, from where it is drawn now. */
	move(id: number, x: number, y: number, z: number, yaw: number): void {
		const e = this.entities.get(id);
		if (!e) return;
		const cur = { ...this.sample(e, this.clock, this.tmp) };
		const to: Pose = { x: this.canon(x), y, z, yaw };
		const dx = this.dx(to.x, cur.x);
		if (Math.hypot(dx, to.y - cur.y, to.z - cur.z) > SNAP_BLOCKS) {
			e.from = to; e.to = { ...to };
		} else {
			e.from = cur; e.to = to;
		}
		e.t0 = this.clock;
	}

	/** A white flash for HURT_MS of game clock. */
	hurt(id: number): void {
		const e = this.entities.get(id);
		if (e) e.hurtUntil = this.clock + HURT_MS;
	}

	remove(id: number, how: 'puff' | 'silent'): void {
		const e = this.entities.get(id);
		if (!e) return;
		if (how === 'puff') {
			const p = this.sample(e, this.clock, this.tmp);
			this.opts.puff(p.x, p.y + e.model.height / 2, p.z, popColor(e.model.color), POP_SPECKS);
		}
		this.drop(id, e);
	}

	clear(): void {
		for (const [id, e] of this.entities) this.drop(id, e);
	}

	boxCount(): number {
		return this.boxes;
	}

	/** Test accessor: the plain look first, then the colour variants in build order. [] for an unknown model. */
	variantsOf(model: string): { tint: string | null; texture: THREE.DataTexture; hurtTexture: THREE.DataTexture | null }[] {
		const m = this.models.get(model);
		if (!m) return [];
		return [m.plain, ...m.tinted.values()].map((v) => ({ tint: v.tint, texture: v.map, hurtTexture: v.hurtMap }));
	}

	/** Test accessor: every distinct material of every model and variant. */
	allMaterials(): THREE.MeshBasicMaterial[] {
		const out = new Set<THREE.MeshBasicMaterial>();
		for (const m of this.models.values()) {
			for (const v of [m.plain, ...m.tinted.values()]) { out.add(v.normal); out.add(v.hurt); }
		}
		return [...out];
	}

	/**
	 * Advances the game clock (not while paused), then draws every mob at its pose, at the image of its x that
	 * `renderX` gives. Drawing and the warm-up countdown run on paused frames too: the camera may still move.
	 */
	update(dtMs: number, paused: boolean, renderX: (x: number) => number): void {
		if (this.probes.length && --this.probeTicks <= 0) this.dropProbes();
		const dt = !paused && dtMs > 0 && Number.isFinite(dtMs) ? dtMs : 0;
		this.clock += dt;
		for (const e of this.entities.values()) {
			const p = this.sample(e, this.clock, this.tmp);
			if (dt > 0) {
				stepMobAnim(e.anim, Math.hypot(this.dx(p.x, e.lastX), p.z - e.lastZ), dt / 1000);
				e.lastX = p.x; e.lastZ = p.z;
			}
			this.place(e, p, renderX);
			const hurting = this.clock < e.hurtUntil;
			if (hurting !== e.hurting) {
				e.hurting = hurting;
				const mat = hurting ? e.variant.hurt : e.variant.normal;
				for (const part of e.parts) part.mesh.material = mat;
			}
			const k = e.model.def.scale;
			for (const part of e.parts) {
				if (part.pivot) part.pivot.rotation.x = limbAngle(part.role, e.anim);
				else if (part.role === 'body' || part.role === 'head') part.mesh.position.y = part.baseY + bodyBob(part.role, e.anim) * k;
			}
		}
	}

	/**
	 * Draws one probe per model AND per material (normal, hurt) far below the world for WARM_TICKS updates, so the
	 * first real mob does not pay the first-draw hitch; also asks for one puff for the same reason (the spark and
	 * flash meshes belong to the particle system, whose owner warms them).
	 */
	warm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
		this.dropProbes();
		for (const m of this.models.values()) {
			for (const mat of new Set([m.normal, m.hurt])) {
				const probe = new THREE.Mesh(m.boxGeo[0], mat);
				probe.position.set(0, WARM_Y, 0);
				probe.frustumCulled = false;
				this.scene.add(probe);
				this.probes.push(probe);
			}
		}
		this.probeTicks = WARM_TICKS;
		this.opts.puff(0, WARM_Y, 0);
		try {
			renderer.compile(this.scene, camera);
		} catch {
			// The first real draw compiles instead.
		}
	}

	/** Frees every geometry, material and texture and removes every mob. The renderer is not usable after it. */
	dispose(): void {
		this.clear();
		this.dropProbes();
		for (const m of this.models.values()) {
			for (const g of m.geometries) g.dispose();
			m.normal.dispose();
			if (m.hurt !== m.normal) m.hurt.dispose();
			m.map.dispose();
			m.hurtMap?.dispose();
			for (const v of m.tinted.values()) {
				v.normal.dispose();
				if (v.hurt !== v.normal) v.hurt.dispose();
				v.map.dispose();
				v.hurtMap?.dispose();
			}
			m.tinted.clear();
		}
		this.models.clear();
		this.disposed = true;
	}

	/** The look for `tint`: the plain one for none, a bad tint or a fifth colour; else the variant, built on first use. */
	private variantFor(m: ModelRes, tint: string | undefined): Variant {
		if (typeof tint !== 'string') return m.plain;
		const key = tint.toLowerCase();
		if (!TINT_RE.test(key)) return m.plain;
		const have = m.tinted.get(key);
		if (have) return have;
		if (m.tinted.size >= MAX_TINTS) return m.plain;
		const rgb: [number, number, number] = [parseInt(key.slice(1, 3), 16), parseInt(key.slice(3, 5), 16), parseInt(key.slice(5, 7), 16)];
		const data = m.packed.data.slice();
		paintBand(m, data, rgb);
		let hurtData: Uint8Array | null = null;
		if (m.packed.hurtData) {
			hurtData = m.packed.hurtData.slice();
			paintBand(m, hurtData, rgb);   // painted again after the flash colours, so the flash keeps the owner colour
		}
		const map = mobTexture(data, m.packed.width, m.packed.height);
		const hurtMap = hurtData ? mobTexture(hurtData, m.packed.width, m.packed.height) : null;
		const normal = m.make(map);
		const v: Variant = { tint: key, map, hurtMap, normal, hurt: hurtMap ? m.make(hurtMap) : normal };
		m.tinted.set(key, v);
		return v;
	}

	private canon(x: number): number {
		return this.opts.wraps ? wrapX(x) : x;
	}

	/** The signed x distance from `b` to `a` the short way round on a wrap world. */
	private dx(a: number, b: number): number {
		return nearImageX(a, b, this.opts.wraps) - b;
	}

	/** The pose drawn at `clock`, written into `out` (canonical x). */
	private sample(e: Entity, clock: number, out: Pose): Pose {
		const f = Math.min(1, Math.max(0, (clock - e.t0) / MOVE_MS));
		const { from, to } = e;
		out.x = this.canon(from.x + this.dx(to.x, from.x) * f);
		out.y = from.y + (to.y - from.y) * f;
		out.z = from.z + (to.z - from.z) * f;
		out.yaw = lerpAngle(from.yaw, to.yaw, f);
		return out;
	}

	private place(e: Entity, p: Pose, renderX: (x: number) => number): void {
		e.group.position.set(renderX(p.x), p.y, p.z);
		e.group.rotation.y = p.yaw;
	}

	private buildPart(group: THREE.Group, m: ModelRes, v: Variant, b: MobBox, i: number, k: number): Part {
		const mesh = new THREE.Mesh(m.boxGeo[i], v.normal);
		mesh.frustumCulled = false;
		mesh.name = b.role;
		if (!LIMB_ROLES.has(b.role)) {
			mesh.position.set(b.pos[0] * k, (b.pos[1] + b.size[1] / 2) * k, b.pos[2] * k);
			group.add(mesh);
			return { role: b.role, mesh, pivot: null, baseY: mesh.position.y };
		}
		const pv = b.pivot ?? [b.pos[0], b.pos[1] + b.size[1], b.pos[2]];
		const pivot = new THREE.Object3D();
		pivot.name = `${b.role}Pivot`;
		pivot.position.set(pv[0] * k, pv[1] * k, pv[2] * k);
		mesh.position.set((b.pos[0] - pv[0]) * k, (b.pos[1] + b.size[1] / 2 - pv[1]) * k, (b.pos[2] - pv[2]) * k);
		pivot.add(mesh);
		group.add(pivot);
		return { role: b.role, mesh, pivot, baseY: mesh.position.y };
	}

	private drop(id: number, e: Entity): void {
		this.scene.remove(e.group);
		this.boxes -= e.model.def.boxes.length;
		this.entities.delete(id);
	}

	private dropProbes(): void {
		for (const p of this.probes) this.scene.remove(p);
		this.probes = [];
		this.probeTicks = 0;
	}
}
