import * as THREE from 'three';
import type { BlockId } from '../../data/blocks.data';
import type { LoadedAtlas } from './atlas';
import { wrapDeltaX } from '../world/coords';
import { RENDER_SPACE } from './render-space';
import { wirePlanet } from './planet-bend';

const GRAVITY = 15;
const BREAK_COUNT = 8;
const MIN_SIZE = 0.12;
const MAX_SIZE = 0.2;
const TTL_MIN = 0.5;
const TTL_MAX = 0.9;
const LATERAL_SPEED = 3;
const UP_SPEED_MIN = 1;
const UP_SPEED_MAX = 4;
const SPIN_SPEED = 6;

/** Toys spec §3.3: the rocket rises FIREWORK_RISE blocks in FIREWORK_ROCKET_S, then bursts. */
export const FIREWORK_RISE = 12;
const FIREWORK_ROCKET_S = 1;
export const FIREWORK_SPARKS_BIG = 60;
export const FIREWORK_SPARKS_SMALL = 20;
/** At most this many bursts (rocket in flight or sparkles alive) are big at once; any extra one is small. */
export const FIREWORK_MAX_BURSTS = 8;
/**
 * At most this many fireworks (rocket or sparkles) are active at once; any extra one is dropped, with no rocket and
 * no sparkles (its block is still used up). Worst case 8 × 60 + 8 × 20 = 640 sparkle meshes (final review: 200 at
 * once gave 4,320 live meshes, one draw call each).
 */
export const FIREWORK_MAX_ACTIVE = 16;
const SPARK_SIZE = 0.15;
const SPARK_SPEED_MIN = 3;
const SPARK_SPEED_MAX = 7;
const SPARK_GRAVITY = 4;
const SPARK_TTL_MIN = 1.2;
const SPARK_TTL_MAX = 2;
/** Lava embers: tiny orange sparks that rise, slow down and wink out. At most EMBER_MAX alive at once. */
export const EMBER_MAX = 24;
const EMBER_SIZE = 0.07;
const EMBER_COLOUR = 0xffa030;
const EMBER_UP_MIN = 1.2;
const EMBER_UP_MAX = 2.4;
const EMBER_LATERAL = 0.4;
const EMBER_GRAVITY = 1.5;
const EMBER_TTL_MIN = 0.7;
const EMBER_TTL_MAX = 1.4;
/**
 * Mod effects (siege spec B §4). Live caps, so the worst frame adds at most 24 + 30 + 24 meshes (plus the one flash):
 * puffs, blast sparks and shots each have their own pool; a spawn past a cap is dropped, never queued.
 */
export const PUFF_MAX = 24;
export const BLAST_SPARKS_MAX = 30;
export const SHOT_MAX = 24;
const PUFF_SIZE = 0.2;
const PUFF_COLOUR = 0xd8d8d8;
const PUFF_DEFAULT_N = 8;
const PUFF_LATERAL = 0.8;
const PUFF_UP_MIN = 0.6;
const PUFF_UP_MAX = 1.6;
const PUFF_GRAVITY = -0.5; // smoke drifts up a little
const PUFF_TTL_MIN = 0.5;
const PUFF_TTL_MAX = 0.9;
const BLAST_COLOURS = [0xffa030, 0xffe060, 0xff6020];
const BLAST_SPEED_MIN = 4;
const BLAST_SPEED_MAX = 9;
const BLAST_TTL_MIN = 0.4;
const BLAST_TTL_MAX = 0.8;
const BLAST_FLASH_S = 0.3;
const BLAST_FLASH_COLOUR = 0xfff0b0;
const SHOT_MIN_S = 0.05;
/** Where the warm probes sit: far below the world, like PrimedOverlay's. */
const PROBE_Y = -1000;
const FIREWORK_COLOURS = [0xff3b3b, 0xffd93b, 0x3bff6b, 0x3bc8ff, 0xc83bff, 0xff3bc8, 0xffffff];

type Burst = { rocket: THREE.Mesh | null; x: number; y: number; z: number; age: number; sparks: number; alive: number };

/** A visual projectile, already resolved by the host: `look` became size, colour and glow; speed is blocks per second. */
export type ShotParams = {
	size: number; color: number; glow: boolean; arc: number; speed: number;
	from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number };
};

type Shot = {
	mesh: THREE.Mesh;
	/** Game-space start x, and the x travel (the short way round on a wrap world); drawn at the image nearest the camera. */
	x0: number; dx: number; y0: number; dy: number; z0: number; dz: number;
	arc: number; age: number; dur: number;
};

type Particle = {
	mesh: THREE.Mesh;
	vx: number;
	vy: number;
	vz: number;
	rx: number;
	ry: number;
	rz: number;
	age: number;
	ttl: number;
	/** Firework sparkles: their own gravity, a shared geometry (never disposed), and the burst they count against. */
	gravity?: number;
	shared?: true;
	burst?: Burst;
	ember?: true;
	/** Mod effects: which live cap the particle counts against, and whether it shrinks to nothing as it ages. */
	pool?: 'puff' | 'blast';
	shrink?: true;
};

export class ParticleSystem {
	private particles: Particle[] = [];
	private bursts: Burst[] = [];
	private sparkGeometry: THREE.BoxGeometry | null = null;
	private sparkMaterials = new Map<number, THREE.MeshBasicMaterial>();
	private emberGeometry: THREE.BoxGeometry | null = null;
	private embers = 0;
	private puffs = 0;
	private blastSparks = 0;
	private puffGeometry: THREE.BoxGeometry | null = null;
	private flashGeometry: THREE.SphereGeometry | null = null;
	private flashMaterial: THREE.MeshBasicMaterial | null = null;
	private flash: { mesh: THREE.Mesh; age: number; radius: number } | null = null;
	private shotGeometries = new Map<number, THREE.BoxGeometry>();
	private shotMaterials = new Map<string, THREE.MeshBasicMaterial>();
	private shots: Shot[] = [];
	private idleShots: THREE.Mesh[] = [];
	private probes: THREE.Mesh[] = [];
	private probeTicks = 0;

	constructor(
		private scene: THREE.Scene,
		private material: THREE.Material,
		private atlas: LoadedAtlas,
	) {}

	spawnBreak(x: number, y: number, z: number, blockId: BlockId) {
		x = RENDER_SPACE.renderX(x); // block x -> its image; the chips then live in render space
		const [u0, v0, u1, v1] = this.atlas.uvFor(blockId, 'px');
		for (let i = 0; i < BREAK_COUNT; i++) {
			const size = MIN_SIZE + Math.random() * (MAX_SIZE - MIN_SIZE);
			const geo = new THREE.BoxGeometry(size, size, size);
			// Remap BoxGeometry's default [0,1]² UVs to the atlas region for this block.
			const uv = geo.getAttribute('uv');
			for (let j = 0; j < uv.count; j++) {
				uv.setXY(j, u0 + uv.getX(j) * (u1 - u0), v0 + uv.getY(j) * (v1 - v0));
			}
			uv.needsUpdate = true;
			// The shared chunk material multiplies by the vertex colour (baked light); a cube without one renders black.
			geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(uv.count * 3).fill(1), 3));
			// It also multiplies by the per-vertex [sun, AO] shade (clouds.ts applyChunkShading): sun 0 so no
			// cloud shadow applies, AO 1 (255, normalized) so the chip keeps its colour. Missing, it reads 0: black.
			const shade = new Uint8Array(uv.count * 2);
			for (let k = 1; k < shade.length; k += 2) shade[k] = 255;
			geo.setAttribute('shade', new THREE.BufferAttribute(shade, 2, true));

			const mesh = new THREE.Mesh(geo, this.material);
			mesh.position.set(
				x + 0.5 + (Math.random() - 0.5) * 0.4,
				y + 0.5 + (Math.random() - 0.5) * 0.4,
				z + 0.5 + (Math.random() - 0.5) * 0.4,
			);
			this.scene.add(mesh);
			this.particles.push({
				mesh,
				vx: (Math.random() - 0.5) * 2 * LATERAL_SPEED,
				vy: UP_SPEED_MIN + Math.random() * (UP_SPEED_MAX - UP_SPEED_MIN),
				vz: (Math.random() - 0.5) * 2 * LATERAL_SPEED,
				rx: (Math.random() - 0.5) * 2 * SPIN_SPEED,
				ry: (Math.random() - 0.5) * 2 * SPIN_SPEED,
				rz: (Math.random() - 0.5) * 2 * SPIN_SPEED,
				age: 0,
				ttl: TTL_MIN + Math.random() * (TTL_MAX - TTL_MIN),
			});
		}
	}

	/**
	 * Toys spec §3.3: a rocket from (x, y, z) rises FIREWORK_RISE blocks in 1 s, then bursts into sparkles in up to 3
	 * random bright colours. `big` asks for FIREWORK_SPARKS_BIG; while FIREWORK_MAX_BURSTS bursts are active, the burst is
	 * small (FIREWORK_SPARKS_SMALL) whatever `big` says.
	 */
	spawnFirework(x: number, y: number, z: number, big: boolean): void {
		x = RENDER_SPACE.renderX(x);
		if (this.bursts.length >= FIREWORK_MAX_ACTIVE) return;
		const sparks = big && this.bursts.length < FIREWORK_MAX_BURSTS ? FIREWORK_SPARKS_BIG : FIREWORK_SPARKS_SMALL;
		const rocket = new THREE.Mesh(this.sparks(), this.sparkMaterial(0xffffff));
		rocket.position.set(x, y, z);
		this.scene.add(rocket);
		this.bursts.push({ rocket, x, y, z, age: 0, sparks, alive: 0 });
	}

	/** One lava ember at (x, y, z); dropped while EMBER_MAX are alive. */
	spawnEmber(x: number, y: number, z: number): void {
		x = RENDER_SPACE.renderX(x);
		if (this.embers >= EMBER_MAX) return;
		const geo = (this.emberGeometry ??= new THREE.BoxGeometry(EMBER_SIZE, EMBER_SIZE, EMBER_SIZE));
		const mesh = new THREE.Mesh(geo, this.sparkMaterial(EMBER_COLOUR));
		mesh.position.set(x, y, z);
		this.scene.add(mesh);
		this.particles.push({
			mesh,
			vx: (Math.random() - 0.5) * 2 * EMBER_LATERAL,
			vy: EMBER_UP_MIN + Math.random() * (EMBER_UP_MAX - EMBER_UP_MIN),
			vz: (Math.random() - 0.5) * 2 * EMBER_LATERAL,
			rx: 0,
			ry: 0,
			rz: 0,
			age: 0,
			ttl: EMBER_TTL_MIN + Math.random() * (EMBER_TTL_MAX - EMBER_TTL_MIN),
			gravity: EMBER_GRAVITY,
			shared: true,
			ember: true,
		});
		this.embers++;
	}

	/**
	 * A little smoke at (x, y, z): up to `n` cubes in `color` that drift up and shrink away. At most PUFF_MAX are alive at
	 * once; the rest of a spawn is dropped. Smoke is shrunk, not faded, so every puff of a colour shares one material.
	 */
	spawnPuff(x: number, y: number, z: number, color: number = PUFF_COLOUR, n: number = PUFF_DEFAULT_N): void {
		x = RENDER_SPACE.renderX(x);
		const count = Math.min(Math.max(0, Math.floor(Number.isFinite(n) ? n : PUFF_DEFAULT_N)), PUFF_MAX - this.puffs);
		if (count <= 0) return;
		const geo = (this.puffGeometry ??= new THREE.BoxGeometry(PUFF_SIZE, PUFF_SIZE, PUFF_SIZE));
		const material = this.sparkMaterial(color);
		for (let i = 0; i < count; i++) {
			const mesh = new THREE.Mesh(geo, material);
			mesh.position.set(x + (Math.random() - 0.5) * 0.3, y + (Math.random() - 0.5) * 0.3, z + (Math.random() - 0.5) * 0.3);
			this.scene.add(mesh);
			this.particles.push({
				mesh,
				vx: (Math.random() - 0.5) * 2 * PUFF_LATERAL,
				vy: PUFF_UP_MIN + Math.random() * (PUFF_UP_MAX - PUFF_UP_MIN),
				vz: (Math.random() - 0.5) * 2 * PUFF_LATERAL,
				rx: 0, ry: 0, rz: 0,
				age: 0,
				ttl: PUFF_TTL_MIN + Math.random() * (PUFF_TTL_MAX - PUFF_TTL_MIN),
				gravity: PUFF_GRAVITY,
				shared: true,
				pool: 'puff',
				shrink: true,
			});
			this.puffs++;
		}
	}

	/**
	 * The look of a treasure blast (visual only): sparks flying out from (x, y, z), at most BLAST_SPARKS_MAX alive in all, and
	 * one flash sphere that swells to `radius` and fades. A second blast restarts the flash (there is one flash mesh).
	 */
	spawnBlast(x: number, y: number, z: number, radius = 3): void {
		x = RENDER_SPACE.renderX(x);
		const r = Number.isFinite(radius) && radius > 0 ? radius : 3;
		const count = Math.min(Math.round(8 + r * 8), BLAST_SPARKS_MAX - this.blastSparks);
		for (let i = 0; i < count; i++) {
			const mesh = new THREE.Mesh(this.sparks(), this.sparkMaterial(BLAST_COLOURS[i % BLAST_COLOURS.length]));
			mesh.position.set(x, y, z);
			this.scene.add(mesh);
			const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, rr = Math.sqrt(1 - u * u);
			const speed = (BLAST_SPEED_MIN + Math.random() * (BLAST_SPEED_MAX - BLAST_SPEED_MIN)) * Math.min(1.5, 0.6 + r / 5);
			this.particles.push({
				mesh, vx: rr * Math.cos(a) * speed, vy: u * speed, vz: rr * Math.sin(a) * speed, rx: 0, ry: 0, rz: 0,
				age: 0, ttl: BLAST_TTL_MIN + Math.random() * (BLAST_TTL_MAX - BLAST_TTL_MIN), gravity: SPARK_GRAVITY,
				shared: true, pool: 'blast', shrink: true,
			});
			this.blastSparks++;
		}
		const geo = (this.flashGeometry ??= new THREE.SphereGeometry(1, 12, 8));
		const mat = this.flashMat();
		if (!this.flash) {
			const mesh = new THREE.Mesh(geo, mat);
			mesh.frustumCulled = false;
			this.scene.add(mesh);
			this.flash = { mesh, age: 0, radius: r };
		}
		this.flash.age = 0;
		this.flash.radius = r;
		this.flash.mesh.position.set(x, y, z);
		this.updateFlash();
	}

	/**
	 * A visual projectile from `from` to `to` at `speed` blocks per second, along a parabola `arc` blocks high at the middle
	 * (0 = straight). It lives for distance / speed seconds and then is gone; damage is rules code. At most SHOT_MAX are in
	 * flight; a shot past the cap is dropped. The meshes are pooled, and geometry and materials are shared by size and look.
	 */
	spawnShot(p: ShotParams): void {
		if (this.shots.length >= SHOT_MAX) return;
		const wraps = RENDER_SPACE.wraps;
		const rawDx = p.to.x - p.from.x;
		const dx = wraps ? wrapDeltaX(rawDx) : rawDx;
		const dy = p.to.y - p.from.y, dz = p.to.z - p.from.z;
		const dist = Math.hypot(dx, dy, dz);
		const dur = Math.max(SHOT_MIN_S, p.speed > 0 ? dist / p.speed : SHOT_MIN_S);
		const mesh = this.idleShots.pop() ?? new THREE.Mesh();
		mesh.geometry = this.shotGeometry(p.size);
		mesh.material = this.shotMaterial(p.color, p.glow);
		mesh.frustumCulled = false;
		this.scene.add(mesh);
		const shot: Shot = { mesh, x0: p.from.x, dx, y0: p.from.y, dy, z0: p.from.z, dz, arc: p.arc > 0 ? p.arc : 0, age: 0, dur };
		this.placeShot(shot);
		this.shots.push(shot);
	}

	/**
	 * Draw every effect mesh once, far below the world, for `ticks` ticks (the tick runs only while the game is unpaused), so the
	 * first puff, blast or shot does not pay the first-draw cost (see PrimedOverlay.warm). Call it once after the scene is built.
	 */
	warm(ticks = 30): void {
		if (this.probes.length > 0) return;
		const meshes = [
			new THREE.Mesh(this.sparks(), this.sparkMaterial(PUFF_COLOUR)),
			new THREE.Mesh((this.puffGeometry ??= new THREE.BoxGeometry(PUFF_SIZE, PUFF_SIZE, PUFF_SIZE)), this.sparkMaterial(PUFF_COLOUR)),
			new THREE.Mesh((this.flashGeometry ??= new THREE.SphereGeometry(1, 12, 8)), this.flashMat()),
			new THREE.Mesh(this.shotGeometry(0.12), this.shotMaterial(0xffffff, false)),
			new THREE.Mesh(this.shotGeometry(0.12), this.shotMaterial(0xffffff, true)),
		];
		for (const m of meshes) {
			m.position.set(0, PROBE_Y, 0);
			m.frustumCulled = false;
			this.scene.add(m);
		}
		this.probes = meshes;
		this.probeTicks = ticks;
	}

	/** Live counts, for tests and the dev oracle. */
	counts(): { puffs: number; blastSparks: number; shots: number; flash: boolean } {
		return { puffs: this.puffs, blastSparks: this.blastSparks, shots: this.shots.length, flash: this.flash !== null };
	}

	private flashMat(): THREE.MeshBasicMaterial {
		if (!this.flashMaterial) {
			this.flashMaterial = new THREE.MeshBasicMaterial({ color: BLAST_FLASH_COLOUR, transparent: true, depthWrite: false, opacity: 0.9 });
			wirePlanet(this.flashMaterial, { squash: true });
		}
		return this.flashMaterial;
	}

	private updateFlash(): void {
		const f = this.flash;
		if (!f) return;
		const t = Math.min(1, f.age / BLAST_FLASH_S);
		const s = Math.max(0.01, f.radius * (0.3 + 0.7 * (1 - (1 - t) * (1 - t))));
		f.mesh.scale.setScalar(s);
		this.flashMat().opacity = 0.9 * (1 - t);
	}

	private shotGeometry(size: number): THREE.BoxGeometry {
		let g = this.shotGeometries.get(size);
		if (!g) {
			g = new THREE.BoxGeometry(size, size, size);
			this.shotGeometries.set(size, g);
		}
		return g;
	}

	private shotMaterial(color: number, glow: boolean): THREE.MeshBasicMaterial {
		const key = `${color}|${glow ? 1 : 0}`;
		let m = this.shotMaterials.get(key);
		if (!m) {
			// A glowing shot is added to what is behind it and writes no depth, so it reads as light.
			m = glow
				? new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
				: new THREE.MeshBasicMaterial({ color });
			wirePlanet(m, { squash: true });
			this.shotMaterials.set(key, m);
		}
		return m;
	}

	private placeShot(s: Shot): void {
		const t = Math.min(1, s.age / s.dur);
		s.mesh.position.set(
			RENDER_SPACE.renderX(s.x0 + s.dx * t),
			s.y0 + s.dy * t + s.arc * 4 * t * (1 - t),
			s.z0 + s.dz * t,
		);
	}

	private sparks(): THREE.BoxGeometry {
		return (this.sparkGeometry ??= new THREE.BoxGeometry(SPARK_SIZE, SPARK_SIZE, SPARK_SIZE));
	}

	private sparkMaterial(colour: number): THREE.MeshBasicMaterial {
		let m = this.sparkMaterials.get(colour);
		if (!m) {
			m = new THREE.MeshBasicMaterial({ color: colour });
			wirePlanet(m, { squash: true });
			this.sparkMaterials.set(colour, m);
		}
		return m;
	}

	private burst(b: Burst): void {
		const colours = [...FIREWORK_COLOURS].sort(() => Math.random() - 0.5).slice(0, 3);
		for (let i = 0; i < b.sparks; i++) {
			const mesh = new THREE.Mesh(this.sparks(), this.sparkMaterial(colours[i % 3]));
			mesh.position.set(b.x, b.y + FIREWORK_RISE, b.z);
			this.scene.add(mesh);
			// A random direction on the sphere, at a random speed.
			const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
			const speed = SPARK_SPEED_MIN + Math.random() * (SPARK_SPEED_MAX - SPARK_SPEED_MIN);
			this.particles.push({
				mesh, vx: r * Math.cos(a) * speed, vy: u * speed, vz: r * Math.sin(a) * speed, rx: 0, ry: 0, rz: 0,
				age: 0, ttl: SPARK_TTL_MIN + Math.random() * (SPARK_TTL_MAX - SPARK_TTL_MIN), gravity: SPARK_GRAVITY, shared: true, burst: b,
			});
			b.alive++;
		}
	}

	tick(dt: number) {
		for (let i = this.particles.length - 1; i >= 0; i--) {
			const p = this.particles[i];
			p.age += dt;
			if (p.age >= p.ttl) {
				this.scene.remove(p.mesh);
				if (!p.shared) p.mesh.geometry.dispose();
				if (p.burst) p.burst.alive--;
				if (p.ember) this.embers--;
				if (p.pool === 'puff') this.puffs--;
				else if (p.pool === 'blast') this.blastSparks--;
				this.particles.splice(i, 1);
				continue;
			}
			p.vy -= (p.gravity ?? GRAVITY) * dt;
			p.mesh.position.x += p.vx * dt;
			p.mesh.position.y += p.vy * dt;
			p.mesh.position.z += p.vz * dt;
			p.mesh.rotation.x += p.rx * dt;
			p.mesh.rotation.y += p.ry * dt;
			p.mesh.rotation.z += p.rz * dt;
			if (p.shrink) p.mesh.scale.setScalar(Math.max(0.01, 1 - p.age / p.ttl));
		}
		for (let i = this.shots.length - 1; i >= 0; i--) {
			const s = this.shots[i];
			s.age += dt;
			if (s.age >= s.dur) {
				this.scene.remove(s.mesh);
				this.idleShots.push(s.mesh);
				this.shots.splice(i, 1);
				continue;
			}
			this.placeShot(s);
		}
		if (this.flash) {
			this.flash.age += dt;
			if (this.flash.age >= BLAST_FLASH_S) {
				this.scene.remove(this.flash.mesh);
				this.flash = null;
			} else this.updateFlash();
		}
		if (this.probes.length > 0 && --this.probeTicks <= 0) {
			for (const m of this.probes) this.scene.remove(m);
			this.probes = [];
		}
		// Rockets after the particles, so a burst's sparkles first move on the next tick.
		for (const b of this.bursts) {
			if (!b.rocket) continue;
			b.age += dt;
			b.rocket.position.y = b.y + FIREWORK_RISE * Math.min(1, b.age / FIREWORK_ROCKET_S);
			if (b.age >= FIREWORK_ROCKET_S) {
				this.scene.remove(b.rocket);
				b.rocket = null;
				this.burst(b);
			}
		}
		this.bursts = this.bursts.filter((b) => b.rocket !== null || b.alive > 0);
	}
}
