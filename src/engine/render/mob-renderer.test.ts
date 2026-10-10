import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { MobRenderer, MOB_BOX_CAP, MOVE_MS, HURT_MS, SNAP_BLOCKS, WARM_TICKS, POP_SPECKS, popColor, type MobRendererOptions } from './mob-renderer';
import { PUFF_MAX } from './particles';
import { PLANET_UNIFORMS } from './planet-bend';
import { nearImageX } from '../world/coords';
import { HUMANOID, CRAWLER, BEAM, boxesModel } from './mob-models.fixture';

const same = (x: number) => x;

function make(over: Partial<MobRendererOptions> = {}) {
	const scene = new THREE.Scene();
	const puff = vi.fn();
	const r = new MobRenderer(scene, { puff, wraps: false, ...over });
	return { scene, r, puff };
}

const group = (scene: THREE.Scene, i = 0) => scene.children.filter((c) => c.name.startsWith('mob-'))[i] as THREE.Group;
const meshesOf = (g: THREE.Object3D): THREE.Mesh[] => { const out: THREE.Mesh[] = []; g.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); }); return out; };
const matOf = (m: THREE.Mesh) => m.material as THREE.MeshBasicMaterial;
/** Runs the renderer `ms` of game time in 10 ms frames. */
function run(r: MobRenderer, ms: number, renderX: (x: number) => number = same, paused = false): void {
	for (let t = 0; t < ms; t += 10) r.update(10, paused, renderX);
}

afterEach(() => { vi.restoreAllMocks(); });

describe('MobRenderer: building a mob', () => {
	it('draws one mesh per box, none frustum-culled, and counts the boxes', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 3, 4, 5, 0);
		expect(id).toBeGreaterThan(0);
		expect(r.boxCount()).toBe(HUMANOID.boxes.length);
		const g = group(scene);
		const meshes = meshesOf(g);
		expect(meshes).toHaveLength(HUMANOID.boxes.length);
		for (const m of meshes) expect(m.frustumCulled).toBe(false);
		expect(g.position.toArray()).toEqual([3, 4, 5]);
		r.remove(id, 'silent');
		expect(r.boxCount()).toBe(0);
		expect(scene.children.some((c) => c.name.startsWith('mob-'))).toBe(false);
	});

	it('an unknown model spawns nothing (-1), and ids are distinct', () => {
		const { r } = make();
		r.registerModel(HUMANOID);
		expect(r.spawn('ghost', 0, 0, 0, 0)).toBe(-1);
		const a = r.spawn('zombie', 0, 0, 0, 0), b = r.spawn('zombie', 0, 0, 0, 0);
		expect(new Set([a, b]).size).toBe(2);
	});

	it('shares one geometry between equal boxes, and between mobs of a model', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		r.spawn('zombie', 0, 0, 0, 0);
		r.spawn('zombie', 5, 0, 0, 0);
		const [a, b] = [group(scene, 0), group(scene, 1)];
		expect(meshesOf(a).map((m) => m.geometry)).toEqual(meshesOf(b).map((m) => m.geometry));
		const arms = ['armL', 'armR'].map((n) => a.getObjectByName(n) as THREE.Mesh);
		expect(arms[0].geometry).toBe(arms[1].geometry);
		const legs = ['legL', 'legR'].map((n) => a.getObjectByName(n) as THREE.Mesh);
		expect(legs[0].geometry).toBe(legs[1].geometry);
		expect(new Set(meshesOf(a).map((m) => m.geometry)).size).toBeLessThan(HUMANOID.boxes.length);
	});

	it('looks at -z at yaw 0, and yaw = atan2(-dx, -dz) turns it to face (dx, dz)', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1]]) {
			r.spawn('zombie', 0, 0, 0, Math.atan2(-dx, -dz));
		}
		[[0, -1], [1, 0], [0, 1], [-1, 0], [1, 1]].forEach(([dx, dz], i) => {
			const v = new THREE.Vector3(0, 0, -1).applyEuler(group(scene, i).rotation);
			const want = new THREE.Vector3(dx, 0, dz).normalize();
			expect(v.distanceTo(want), `facing ${dx},${dz}`).toBeLessThan(1e-9);
		});
	});

	it('the head box sits at its pos, scaled; a limb turns about its pivot', () => {
		const { scene, r } = make();
		r.registerModel({ ...HUMANOID, name: 'big', scale: 2 });
		r.spawn('big', 0, 0, 0, 0);
		const g = group(scene);
		expect((g.getObjectByName('head') as THREE.Mesh).position.toArray()).toEqual([0, 28 * 2 / 16, 0]);
		const pivot = g.getObjectByName('legLPivot')!;
		expect(pivot.position.toArray()).toEqual([-2 * 2 / 16, 12 * 2 / 16, 0]); // top centre of the leg
		expect(g.getObjectByName('legL')!.position.y).toBeCloseTo(-6 * 2 / 16, 9);
	});

	it('the geometry is the box size times the model scale', () => {
		const { scene, r } = make();
		r.registerModel({ ...HUMANOID, name: 'big', scale: 2 });
		r.spawn('big', 0, 0, 0, 0);
		const head = (scene.children[0].getObjectByName('head') as THREE.Mesh).geometry as THREE.BoxGeometry;
		expect([head.parameters.width, head.parameters.height, head.parameters.depth]).toEqual([1, 1, 1]); // 8 units at scale 2
		const arm = (scene.children[0].getObjectByName('armL') as THREE.Mesh).geometry as THREE.BoxGeometry;
		expect([arm.parameters.width, arm.parameters.height, arm.parameters.depth]).toEqual([0.5, 1.5, 0.5]);
	});

	it('a registered name is not registered twice', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		r.spawn('zombie', 0, 0, 0, 0);
		const mat = matOf(meshesOf(group(scene))[0]);
		r.registerModel({ ...HUMANOID, scale: 9 });
		r.spawn('zombie', 0, 0, 0, 0);
		expect(matOf(meshesOf(group(scene, 1))[0])).toBe(mat);
	});
});

describe('MobRenderer: the box cap', () => {
	it('refuses a spawn that would pass 260 boxes, accepts the one that reaches it, and takes it back on remove', () => {
		const { r } = make();
		expect(MOB_BOX_CAP).toBe(260);
		r.registerModel(boxesModel('m13', 13));
		const ids: number[] = [];
		for (let i = 0; i < 20; i++) ids.push(r.spawn('m13', i, 0, 0, 0));
		expect(ids.every((i) => i > 0)).toBe(true);
		expect(r.boxCount()).toBe(260);
		expect(r.spawn('m13', 0, 0, 0, 0)).toBe(-1);
		expect(r.boxCount()).toBe(260);
		r.remove(ids[3], 'silent');
		expect(r.boxCount()).toBe(247);
		expect(r.spawn('m13', 0, 0, 0, 0)).toBeGreaterThan(0);
		r.clear();
		expect(r.boxCount()).toBe(0);
	});

	it('counts by boxes, not by mobs', () => {
		const { r } = make();
		r.registerModel(boxesModel('m30', 30));
		r.registerModel(boxesModel('m1', 1));
		for (let i = 0; i < 8; i++) expect(r.spawn('m30', 0, 0, 0, 0)).toBeGreaterThan(0); // 240
		expect(r.spawn('m30', 0, 0, 0, 0)).toBe(-1);
		for (let i = 0; i < 20; i++) expect(r.spawn('m1', 0, 0, 0, 0)).toBeGreaterThan(0); // 260
		expect(r.spawn('m1', 0, 0, 0, 0)).toBe(-1);
	});
});

describe('MobRenderer: textures and materials', () => {
	it('one nearest, unmipped, sRGB, unflipped texture per model, one texel for a plain model', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		r.registerModel(BEAM);
		r.spawn('zombie', 0, 0, 0, 0);
		r.spawn('beam', 0, 0, 0, 0);
		const tex = (g: THREE.Object3D) => matOf(meshesOf(g)[0]).map!;
		const zt = tex(group(scene, 0)) as THREE.DataTexture, bt = tex(group(scene, 1)) as THREE.DataTexture;
		expect([zt.image.width, zt.image.height]).toEqual([32, 32]);
		expect([bt.image.width, bt.image.height]).toEqual([1, 1]);
		for (const t of [zt, bt]) {
			expect(t.magFilter).toBe(THREE.NearestFilter);
			expect(t.minFilter).toBe(THREE.NearestFilter);
			expect(t.generateMipmaps).toBe(false);
			expect(t.colorSpace).toBe(THREE.SRGBColorSpace);
			expect(t.flipY).toBe(false);
		}
	});

	it('a hurt flash swaps between two prebuilt planet-wired materials; clone is never called', () => {
		const cloneMat = vi.spyOn(THREE.Material.prototype, 'clone');
		const cloneTex = vi.spyOn(THREE.Texture.prototype, 'clone');
		const cloneObj = vi.spyOn(THREE.Object3D.prototype, 'clone');
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const ids = [r.spawn('zombie', 0, 0, 0, 0), r.spawn('zombie', 3, 0, 0, 0)];
		const seen = new Set<THREE.Material>();
		const sweep = () => { for (const i of [0, 1]) for (const m of meshesOf(group(scene, i))) seen.add(matOf(m)); };

		run(r, 10); sweep();
		const normal = matOf(meshesOf(group(scene, 0))[0]);
		expect(meshesOf(group(scene, 0)).every((m) => matOf(m) === normal)).toBe(true);

		r.hurt(ids[0]);
		run(r, 10); sweep();
		const flash = matOf(meshesOf(group(scene, 0))[0]);
		expect(flash).not.toBe(normal);
		expect(meshesOf(group(scene, 0)).every((m) => matOf(m) === flash)).toBe(true);
		expect(meshesOf(group(scene, 1)).every((m) => matOf(m) === normal)).toBe(true); // the other mob is untouched
		expect(flash.map).not.toBe(normal.map);

		run(r, HURT_MS + 20); sweep();
		expect(matOf(meshesOf(group(scene, 0))[0])).toBe(normal);

		r.hurt(ids[1]); run(r, 10); sweep(); run(r, HURT_MS + 20); sweep();
		expect(seen.size).toBe(2); // the same two objects, all along
		for (const m of seen) {
			expect(m.customProgramCacheKey().endsWith('|planet')).toBe(true);
			// squash: true on both: the wired hook hands the shared squash uniform to the shader
			const shader = { uniforms: {} as Record<string, unknown> };
			m.onBeforeCompile(shader as never, {} as never);
			expect(shader.uniforms.uCurve).toBe(PLANET_UNIFORMS.uCurve);
			expect(shader.uniforms.uSquash).toBe(PLANET_UNIFORMS.uSquash);
		}
		expect(cloneMat).not.toHaveBeenCalled();
		expect(cloneTex).not.toHaveBeenCalled();
		expect(cloneObj).not.toHaveBeenCalled();
	});

	it('the flash lasts HURT_MS of game clock, and a paused game does not run it down', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		const mat = () => matOf(meshesOf(group(scene))[0]);
		run(r, 10);
		const normal = mat();
		r.hurt(id);
		run(r, 10);
		const flash = mat();
		expect(flash).not.toBe(normal);
		run(r, 5000, same, true);
		expect(mat()).toBe(flash);
		run(r, HURT_MS - 50);
		expect(mat()).toBe(flash);
		run(r, 100);
		expect(mat()).toBe(normal);
	});

	it('a model with only static boxes has one material both ways, and fog:false reaches the material', () => {
		const { scene, r } = make();
		r.registerModel(BEAM);
		r.registerModel(HUMANOID);
		const id = r.spawn('beam', 0, 0, 0, 0);
		r.spawn('zombie', 0, 0, 0, 0);
		const beam = matOf(meshesOf(group(scene, 0))[0]);
		r.hurt(id); run(r, 20);
		expect(matOf(meshesOf(group(scene, 0))[0])).toBe(beam);
		expect(beam.fog).toBe(false);
		expect(matOf(meshesOf(group(scene, 1))[0]).fog).toBe(true);
		expect(beam.customProgramCacheKey().endsWith('|planet')).toBe(true);
	});

	it('the three models make 5 materials: normal and hurt for the two with moving boxes, one for the beam', () => {
		const { scene, r } = make();
		for (const d of [HUMANOID, CRAWLER, BEAM]) { r.registerModel(d); r.spawn(d.name, 0, 0, 0, 0); }
		const mats = () => { const out = new Set<THREE.Material>(); for (const g of scene.children) for (const m of meshesOf(g)) out.add(matOf(m)); return out; };
		const normal = mats();
		expect(normal.size).toBe(3);
		r.hurt(1); r.hurt(2); r.hurt(3); run(r, 20);
		const hurt = mats();
		expect(hurt.size).toBe(3);
		expect(new Set([...normal, ...hurt]).size).toBe(5);
		expect([...hurt].filter((m) => normal.has(m))).toHaveLength(1); // the beam
	});
});

describe('MobRenderer: moving', () => {
	it('slides over MOVE_MS from where it is drawn, and is there at the end', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		run(r, 30);
		expect(group(scene).position.x).toBe(0); // a spawned mob stays put
		r.move(id, 4, 2, 6, 0);
		r.update(MOVE_MS / 2, false, same);
		expect(group(scene).position.toArray()).toEqual([2, 1, 3]);
		r.update(MOVE_MS / 2, false, same);
		expect(group(scene).position.toArray()).toEqual([4, 2, 6]);
		r.update(500, false, same);
		expect(group(scene).position.toArray()).toEqual([4, 2, 6]);
	});

	it('a new move starts from the pose drawn now, not from the old target', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.move(id, 6, 0, 0, 0);
		r.update(50, false, same);
		expect(group(scene).position.x).toBeCloseTo(3, 9);
		r.move(id, 9, 0, 0, 0);
		r.update(50, false, same);
		expect(group(scene).position.x).toBeCloseTo(6, 9); // from 3, half way to 9; from the old target 6 it would be 7.5
		r.update(50, false, same);
		expect(group(scene).position.x).toBeCloseTo(9, 9);
	});

	it('a jump over SNAP_BLOCKS puts the mob there; SNAP_BLOCKS itself slides', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.move(id, SNAP_BLOCKS, 0, 0, 0);
		r.update(10, false, same);
		expect(group(scene).position.x).toBeLessThan(SNAP_BLOCKS);
		r.update(MOVE_MS, false, same);
		r.move(id, SNAP_BLOCKS + 0.5 + SNAP_BLOCKS, 0, 0, 0);
		r.update(1, false, same);
		expect(group(scene).position.x).toBe(2 * SNAP_BLOCKS + 0.5);
		// vertical counts: a 9-block fall snaps too
		r.move(id, 2 * SNAP_BLOCKS + 0.5, 9, 0, 0);
		r.update(1, false, same);
		expect(group(scene).position.y).toBe(9);
	});

	it('turns the short way round', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 3.0);
		r.move(id, 0, 0, 0, -3.0);
		r.update(MOVE_MS / 2, false, same);
		const y = group(scene).rotation.y;
		expect(Math.abs(Math.abs(y) - Math.PI)).toBeLessThan(0.2); // through pi, not through 0
	});

	it('a wrap world: x = 510 to x = 2 goes the 4 blocks across the seam, drawn next to the camera', () => {
		const { scene, r } = make({ wraps: true });
		r.registerModel(HUMANOID);
		const cam = 510;
		const renderX = (x: number) => nearImageX(x, cam, true);
		const id = r.spawn('zombie', 510, 0, 0, 0);
		r.update(0, false, renderX);
		expect(group(scene).position.x).toBe(510);
		r.move(id, 2, 0, 0, 0);
		const xs: number[] = [];
		for (let i = 0; i < 10; i++) { r.update(10, false, renderX); xs.push(group(scene).position.x); }
		expect(xs[4]).toBeCloseTo(512, 6); // half way = the seam
		for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(0.4, 6);
		expect(xs[9]).toBeCloseTo(514, 6);
	});

	it('a wrap world measures the snap the short way: 4 blocks across the seam slides, 10 snap; a flat world does not wrap', () => {
		const wrapped = make({ wraps: true });
		wrapped.r.registerModel(HUMANOID);
		const id = wrapped.r.spawn('zombie', 508, 0, 0, 0);
		wrapped.r.move(id, 4, 0, 0, 0); // 8 blocks east across the seam: slides
		wrapped.r.update(10, false, (x) => nearImageX(x, 508, true));
		expect(group(wrapped.scene).position.x).toBeLessThan(512);
		wrapped.r.update(MOVE_MS, false, (x) => nearImageX(x, 508, true));
		wrapped.r.move(id, 6, 0, 0, 0); // 2 blocks on
		wrapped.r.update(MOVE_MS, false, (x) => nearImageX(x, 508, true));
		wrapped.r.move(id, 300, 0, 0, 0); // far away either way round: snap
		wrapped.r.update(1, false, (x) => x);
		expect(group(wrapped.scene).position.x).toBe(300);

		const flat = make({ wraps: false });
		flat.r.registerModel(HUMANOID);
		const f = flat.r.spawn('zombie', 508, 0, 0, 0);
		flat.r.move(f, 4, 0, 0, 0); // 504 blocks: snap, no seam
		flat.r.update(1, false, same);
		expect(group(flat.scene).position.x).toBe(4);
	});

	it('spawn and move canonicalise x on a wrap world', () => {
		const { scene, r } = make({ wraps: true });
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 514, 0, 0, 0);
		r.update(0, false, same);
		expect(group(scene).position.x).toBe(2);
		r.move(id, -3, 0, 0, 0);
		r.update(MOVE_MS, false, same);
		expect(group(scene).position.x).toBeCloseTo(509, 9);
	});

	it('renderX is applied on every update, including paused ones', () => {
		const { scene, r } = make({ wraps: true });
		r.registerModel(HUMANOID);
		r.spawn('zombie', 5, 0, 0, 0);
		r.update(10, true, (x) => x);
		expect(group(scene).position.x).toBe(5);
		r.update(10, true, (x) => x + 512);
		expect(group(scene).position.x).toBe(517);
		r.update(10, false, (x) => x - 512);
		expect(group(scene).position.x).toBe(-507);
	});
});

describe('MobRenderer: the game clock', () => {
	it('stands still while paused, however many frames and however long they are, and goes on after', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.move(id, 6, 0, 0, 0);
		r.update(50, false, same);
		expect(group(scene).position.x).toBeCloseTo(3, 9);
		for (let i = 0; i < 100; i++) r.update(1000, true, same);
		expect(group(scene).position.x).toBeCloseTo(3, 9);
		r.update(50, false, same);
		expect(group(scene).position.x).toBeCloseTo(6, 9);
	});

	it('a move made while paused waits for the game to run', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.update(10, true, same);
		r.move(id, 4, 0, 0, 0);
		r.update(500, true, same);
		expect(group(scene).position.x).toBe(0);
		r.update(MOVE_MS, false, same);
		expect(group(scene).position.x).toBe(4);
	});

	it('ignores a negative, zero or non-finite frame time', () => {
		const { scene, r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.move(id, 6, 0, 0, 0);
		for (const dt of [-500, 0, NaN, Infinity]) r.update(dt, false, same);
		expect(group(scene).position.x).toBe(0);
	});
});

describe('MobRenderer: role animation', () => {
	function walkOne(model = HUMANOID, speed = 2.4, ms = 1500) {
		const { scene, r } = make();
		r.registerModel(model);
		const id = r.spawn(model.name, 0, 0, 0, 0);
		let x = 0;
		for (let t = 0; t < ms; t += 100) {
			x += speed * 0.1;
			r.move(id, x, 0, 0, 0);
			r.update(100, false, same);
		}
		return { scene, r, id, x };
	}
	const rot = (g: THREE.Object3D, n: string) => g.getObjectByName(`${n}Pivot`)!.rotation.x;

	it('a walking humanoid swings legs in opposition and each arm against its leg', () => {
		const { scene } = walkOne();
		const g = group(scene);
		expect(Math.abs(rot(g, 'legL'))).toBeGreaterThan(0.05);
		expect(rot(g, 'legL')).toBeCloseTo(-rot(g, 'legR'), 9);
		expect(rot(g, 'armL')).toBeCloseTo(-rot(g, 'armR'), 9);
		expect(Math.sign(rot(g, 'armL'))).toBe(-Math.sign(rot(g, 'legL')));
	});

	it('the crawler walks in two alternating tripods', () => {
		const { scene } = walkOne(CRAWLER, 2, 1700);
		const g = group(scene);
		const a = [0, 1, 2, 3, 4, 5].map((i) => rot(g, `leg${i}`));
		expect(Math.abs(a[0])).toBeGreaterThan(0.05);
		expect(a[2]).toBeCloseTo(a[0], 9);
		expect(a[4]).toBeCloseTo(a[0], 9);
		for (const i of [1, 3, 5]) expect(a[i]).toBeCloseTo(-a[0], 9);
	});

	it('stands still when it does not move, and settles after a walk', () => {
		const { scene, r, id, x } = walkOne();
		r.move(id, x, 0, 0, 0);
		run(r, 3000);
		const g = group(scene);
		expect(Math.abs(rot(g, 'legL'))).toBeLessThan(0.02);
		expect(Math.abs(rot(g, 'armR'))).toBeLessThan(0.02);
	});

	it('a paused game freezes the limbs; a snap does not walk', () => {
		const { scene, r, id, x } = walkOne();
		const g = group(scene);
		const before = rot(g, 'legL');
		run(r, 2000, same, true);
		expect(rot(g, 'legL')).toBe(before);
		r.move(id, x + 50, 0, 0, 0); // a jump
		run(r, 3000);
		expect(Math.abs(rot(g, 'legL'))).toBeLessThan(0.02);
	});

	it('the body dips while walking; static boxes never move', () => {
		const { scene } = walkOne(CRAWLER, 2, 1700);
		const body = group(scene).getObjectByName('body') as THREE.Mesh;
		expect(body.position.y).toBeLessThanOrEqual(5 / 16 * 1 + 1e-12);
		const { scene: s2, r: r2 } = make();
		r2.registerModel(BEAM);
		const id = r2.spawn('beam', 0, 0, 0, 0);
		const before = meshesOf(group(s2)).map((m) => m.position.toArray());
		for (let i = 0; i < 10; i++) { r2.move(id, i, 0, 0, 0); r2.update(100, false, same); }
		expect(meshesOf(group(s2)).map((m) => m.position.toArray())).toEqual(before);
		expect(group(s2).getObjectByName('static')!.parent).toBe(group(s2));
	});
});

describe('MobRenderer: removal and puffs', () => {
	it('remove(puff) puffs once at the mob middle in game space; silent and clear do not', () => {
		const { r, puff } = make({ wraps: true });
		r.registerModel(HUMANOID);
		const a = r.spawn('zombie', 507, 3, 9, 0);
		r.remove(a, 'puff');
		expect(puff).toHaveBeenCalledTimes(1);
		const [x, y, z, color, n] = puff.mock.calls[0];
		expect([x, y, z]).toEqual([507, 3 + 32 / 16 / 2, 9]); // the zombie is 2 blocks tall
		expect(color).toBe(popColor(0x3b6ea5)); // a light tint of the body colour, not the body colour
		expect(n).toBe(POP_SPECKS);
		const b = r.spawn('zombie', 1, 0, 0, 0);
		r.remove(b, 'silent');
		r.spawn('zombie', 1, 0, 0, 0);
		r.clear();
		r.remove(a, 'puff'); // already gone
		expect(puff).toHaveBeenCalledTimes(1);
		expect(r.boxCount()).toBe(0);
	});

	it('a pop is a happy puff: lighter than the body, more specks than the default 8, and inside the particle cap', () => {
		expect(POP_SPECKS).toBeGreaterThan(8);
		expect(POP_SPECKS).toBeLessThanOrEqual(PUFF_MAX);
		const lum = (c: number) => 0.3 * ((c >> 16) & 255) + 0.59 * ((c >> 8) & 255) + 0.11 * (c & 255);
		for (const c of [0x3b6ea5, 0x802828, 0x7a3fb0, 0x000000, 0xffffff]) {
			expect(lum(popColor(c)), c.toString(16)).toBeGreaterThanOrEqual(lum(c));
			if (c !== 0xffffff) expect(lum(popColor(c)), c.toString(16)).toBeGreaterThan(lum(c) + 40);
		}
		// A tint of the body, not plain white: the order of the channels is kept.
		const t = popColor(0x802828);
		expect((t >> 16) & 255).toBeGreaterThan((t >> 8) & 255);
		expect(popColor(0xffffff)).toBe(0xffffff);
	});

	it('a puff comes from the pose drawn now, mid-move', () => {
		const { r, puff } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.move(id, 6, 0, 0, 0);
		r.update(50, false, same);
		r.remove(id, 'puff');
		expect(puff.mock.calls[0][0]).toBeCloseTo(3, 9);
	});

	it('calls on a mob that is gone are harmless', () => {
		const { r } = make();
		r.registerModel(HUMANOID);
		const id = r.spawn('zombie', 0, 0, 0, 0);
		r.remove(id, 'silent');
		expect(() => { r.move(id, 1, 1, 1, 1); r.hurt(id); r.remove(id, 'puff'); r.update(10, false, same); }).not.toThrow();
	});
});

describe('MobRenderer: warm', () => {
	it('draws one probe per model and per material far below the world for WARM_TICKS updates', () => {
		const { scene, r, puff } = make();
		for (const d of [HUMANOID, CRAWLER, BEAM]) r.registerModel(d);
		const compile = vi.fn();
		const camera = new THREE.PerspectiveCamera();
		r.warm({ compile } as unknown as THREE.WebGLRenderer, camera);
		const probes = scene.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[];
		expect(probes).toHaveLength(5); // 2 + 2 + 1
		expect(new Set(probes.map(matOf)).size).toBe(5);
		for (const p of probes) { expect(p.position.y).toBe(-1000); expect(p.frustumCulled).toBe(false); }
		expect(compile).toHaveBeenCalledWith(scene, camera);
		expect(puff).toHaveBeenCalledWith(0, -1000, 0);
		for (let i = 0; i < WARM_TICKS - 1; i++) r.update(10, i % 2 === 0, same); // paused frames count too
		expect(scene.children.filter((c) => (c as THREE.Mesh).isMesh)).toHaveLength(5);
		r.update(10, false, same);
		expect(scene.children.filter((c) => (c as THREE.Mesh).isMesh)).toHaveLength(0);
	});

	it('survives a renderer that cannot compile', () => {
		const { r } = make();
		r.registerModel(HUMANOID);
		expect(() => r.warm({ compile() { throw new Error('no gl'); } } as unknown as THREE.WebGLRenderer, new THREE.PerspectiveCamera())).not.toThrow();
	});
});

describe('MobRenderer: dispose', () => {
	it('frees every geometry, material and texture, and removes every mob and probe', () => {
		const { scene, r } = make();
		for (const d of [HUMANOID, CRAWLER, BEAM]) { r.registerModel(d); r.spawn(d.name, 0, 0, 0, 0); }
		r.warm({ compile() {} } as unknown as THREE.WebGLRenderer, new THREE.PerspectiveCamera());
		r.hurt(1); run(r, 20); // the hurt materials are on the meshes now; the probes hold the other ones
		const geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.MeshBasicMaterial>();
		scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { geos.add(m.geometry); mats.add(matOf(m)); } });
		const texs = new Set<THREE.Texture>([...mats].map((m) => m.map!));
		expect(geos.size).toBeGreaterThan(5);
		expect(mats.size).toBe(5);
		const freed: unknown[] = [];
		for (const o of [...geos, ...mats, ...texs] as THREE.EventDispatcher<{ dispose: object }>[]) o.addEventListener('dispose', () => freed.push(o));
		r.dispose();
		expect(new Set(freed)).toEqual(new Set([...geos, ...mats, ...texs]));
		expect(freed).toHaveLength(geos.size + mats.size + texs.size); // each once
		expect(scene.children).toHaveLength(0);
		expect(r.boxCount()).toBe(0);
		expect(r.spawn('zombie', 0, 0, 0, 0)).toBe(-1);
		r.registerModel(HUMANOID); // a dead renderer takes no new model
		expect(r.spawn('zombie', 0, 0, 0, 0)).toBe(-1);
	});

	it('a model whose hurt material is its normal one is disposed once', () => {
		const { r } = make();
		r.registerModel(BEAM);
		r.spawn('beam', 0, 0, 0, 0);
		const mats: THREE.Material[] = [];
		const spy = vi.spyOn(THREE.Material.prototype, 'dispose').mockImplementation(function (this: THREE.Material) { mats.push(this); });
		r.dispose();
		expect(mats).toHaveLength(1);
		spy.mockRestore();
	});
});
