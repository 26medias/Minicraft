import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { MobRenderer } from './mob-renderer';
import { packModel, hurtRgb } from './mob-skin';
import { faceRects } from './skin-uv';
import { HUMANOID, BEAM } from './mob-models.fixture';
import { OWNER_PALETTE } from '../../mods/palette';
import type { MobModelDef } from '../../mods/types';

/** Owner colour bands (siege spec C, section 8). THREE runs without WebGL, like mob-renderer.test.ts. */

afterEach(() => { vi.restoreAllMocks(); });

const same = (x: number) => x;
const ZOMBIE: MobModelDef = { ...HUMANOID, name: 'siege:zombie' };
/** A model whose body box is a net (it has a mark), so the band is a real band and not one texel. */
const NET_BODY: MobModelDef = {
	name: 'siege:crawler', scale: 1, boxes: [
		{ role: 'body', size: [10, 10, 12], pos: [0, 4, 0], color: 0x7a3fb0, accent: 0x4a2480, marks: [{ face: 'top', rect: [1, 2, 3, 3], color: 0xffe23a }] },
		{ role: 'head', size: [6, 5, 6], pos: [0, 4, -9], color: 0x5a2d8c, marks: [{ face: 'front', rect: [1, 1, 1, 2], color: 0xffffff }] },
	],
};

function rendererWith(...defs: MobModelDef[]): MobRenderer {
	const r = new MobRenderer(new THREE.Scene(), { puff: vi.fn(), wraps: false });
	for (const d of defs) r.registerModel(d);
	return r;
}
const rendererWithZombie = () => rendererWith(ZOMBIE);
const bytes = (t: THREE.DataTexture): Uint8Array => t.image.data as Uint8Array;
const rgbAt = (d: Uint8Array, i: number): number[] => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
const ORANGE = [0xff, 0x8a, 0x00];

/** The texel indexes where two same-size textures differ. */
function changed(a: Uint8Array, b: Uint8Array): number[] {
	expect(b.length).toBe(a.length);
	const out: number[] = [];
	for (let i = 0; i < a.length / 4; i++) {
		if (a[i * 4] !== b[i * 4] || a[i * 4 + 1] !== b[i * 4 + 1] || a[i * 4 + 2] !== b[i * 4 + 2]) out.push(i);
	}
	return out;
}

describe('owner colour bands', () => {
	it('a band, not a multiply: the changed texels are a minority and hold the exact palette colour', () => {
		const r = rendererWithZombie();
		r.spawn('siege:zombie', 0, 64, 0, 0);                       // plain
		r.spawn('siege:zombie', 1, 64, 0, 0, '#ff8a00');            // Orange
		const [plain, band] = r.variantsOf('siege:zombie');
		const a = bytes(plain.texture), b = bytes(band.texture);
		let n = 0;
		for (let i = 0; i < a.length; i += 4) {
			if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
				n++;
				expect([b[i], b[i + 1], b[i + 2]]).toEqual([0xff, 0x8a, 0x00]);   // exact, not a product with the body colour
			}
		}
		expect(n).toBeGreaterThan(0);
		expect(n).toBeLessThan((a.length / 4) * 0.35);
	});

	it('on a body with a net the band covers rows 40 to 60 percent of the four side faces and nothing else', () => {
		const r = rendererWith(NET_BODY);
		r.spawn('siege:crawler', 0, 64, 0, 0);
		r.spawn('siege:crawler', 0, 64, 0, 0, '#3a5bff');
		const [plain, band] = r.variantsOf('siege:crawler');
		const packed = packModel(NET_BODY.boxes);
		const body = packed.rects[packed.rectOf[0]];
		const f = faceRects(body.x, body.y, 10, 10, 12);
		const W = packed.width;
		const want = new Set<number>();
		for (const face of [f.front, f.back, f.left, f.right]) {
			const y0 = Math.floor(0.4 * face.h), y1 = Math.max(y0 + 1, Math.ceil(0.6 * face.h));
			for (let y = face.y + y0; y < face.y + y1; y++) for (let x = face.x; x < face.x + face.w; x++) want.add(y * W + x);
		}
		const got = changed(bytes(plain.texture), bytes(band.texture));
		expect(new Set(got)).toEqual(want);
		for (const i of got) expect(rgbAt(bytes(band.texture), i)).toEqual([0x3a, 0x5b, 0xff]);
		// the top and bottom faces and the head keep their pixels
		for (const face of [f.top, f.bottom]) {
			for (let y = face.y; y < face.y + face.h; y++) for (let x = face.x; x < face.x + face.w; x++) expect(got).not.toContain(y * W + x);
		}
	});

	it('a model with no body role is banded on its whole first box (the gate beam)', () => {
		const r = rendererWith(BEAM);
		r.spawn('beam', 0, 64, 0, 0, '#ff2fd0');
		const [plain, band] = r.variantsOf('beam');
		const got = changed(bytes(plain.texture), bytes(band.texture));
		expect(got.length).toBeGreaterThan(0);
		for (const i of got) expect(rgbAt(bytes(band.texture), i)).toEqual([0xff, 0x2f, 0xd0]);
		expect(band.hurtTexture).toBeNull();   // every box is static: nothing flashes
	});

	it('a net first box with no body role is banded over its whole net', () => {
		const def: MobModelDef = { name: 'arch', scale: 1, boxes: [{ role: 'static', size: [4, 6, 4], pos: [0, 0, 0], color: 0x9a4be0, marks: [{ face: 'front', rect: [0, 0, 1, 1], color: 0xffffff }] }] };
		const r = rendererWith(def);
		r.spawn('arch', 0, 64, 0, 0, '#00e5ff');
		const [plain, band] = r.variantsOf('arch');
		const packed = packModel(def.boxes);
		const rect = packed.rects[0];
		const got = changed(bytes(plain.texture), bytes(band.texture));
		for (const i of got) expect(rgbAt(bytes(band.texture), i)).toEqual([0x00, 0xe5, 0xff]);
		const f = faceRects(rect.x, rect.y, 4, 6, 4);
		// every texel of all six faces is the band colour (the one white mark texel is covered too)
		for (const face of Object.values(f)) {
			for (let y = face.y; y < face.y + face.h; y++) for (let x = face.x; x < face.x + face.w; x++) expect(rgbAt(bytes(band.texture), y * packed.width + x)).toEqual([0x00, 0xe5, 0xff]);
		}
	});

	it('at most 4 variants per model; the fifth colour draws plain; clone is never called', () => {
		const r = rendererWithZombie();
		const cloneSpy = vi.spyOn(THREE.Material.prototype, 'clone');
		for (const c of ['#ff8a00', '#3a5bff', '#ff2fd0', '#00e5ff', '#00ff88']) r.spawn('siege:zombie', 0, 64, 0, 0, c);
		const v = r.variantsOf('siege:zombie');
		expect(v.filter((x) => x.tint !== null)).toHaveLength(4);
		expect(v.map((x) => x.tint)).not.toContain('#00ff88');
		expect(cloneSpy).not.toHaveBeenCalled();
	});

	it('the fifth colour is drawn with the plain texture, and the four palette colours all fit', () => {
		const r = rendererWithZombie();
		const scene = (r as unknown as { scene: THREE.Scene }).scene;
		for (const p of OWNER_PALETTE) r.spawn('siege:zombie', 0, 64, 0, 0, p.hex);
		r.spawn('siege:zombie', 0, 64, 0, 0, '#00ff88');
		const groups = scene.children.filter((c) => c.name.startsWith('mob-')) as THREE.Group[];
		const mapOf = (g: THREE.Group): THREE.Texture | null => ((g.getObjectByName('body') as THREE.Mesh).material as THREE.MeshBasicMaterial).map;
		const [plain, ...tinted] = r.variantsOf('siege:zombie');
		expect(tinted).toHaveLength(4);
		expect(groups.slice(0, 4).map(mapOf)).toEqual(tinted.map((t) => t.texture));
		expect(mapOf(groups[4])).toBe(plain.texture);
	});

	it('a tint that is not #rrggbb draws plain and builds no variant; one colour is built once, in any letter case', () => {
		const r = rendererWithZombie();
		for (const bad of ['red', '#fff', '#ff8a0', '#ff8a00ff', 'ff8a00', '#gg0000', '']) r.spawn('siege:zombie', 0, 64, 0, 0, bad);
		expect(r.variantsOf('siege:zombie')).toHaveLength(1);
		r.spawn('siege:zombie', 0, 64, 0, 0, '#FF8A00');
		expect(r.variantsOf('siege:zombie').map((v) => v.tint)).toEqual([null, '#ff8a00']);   // upper case is accepted and stored lower case
		r.spawn('siege:zombie', 0, 64, 0, 0, '#ff8a00');
		expect(r.variantsOf('siege:zombie').map((v) => v.tint)).toEqual([null, '#ff8a00']);
	});

	it('the shader program count equals the untinted count', () => {
		const keys = (r: MobRenderer) => new Set(r.allMaterials().map((m) => m.customProgramCacheKey()));
		const plain = rendererWithZombie(); plain.spawn('siege:zombie', 0, 64, 0, 0);
		const tinted = rendererWithZombie(); for (const c of ['#ff8a00', '#3a5bff', '#ff2fd0']) tinted.spawn('siege:zombie', 0, 64, 0, 0, c);
		expect(tinted.allMaterials().length).toBeGreaterThan(plain.allMaterials().length);   // the variants are real
		expect(keys(tinted).size).toBe(keys(plain).size);
		for (const m of tinted.allMaterials()) expect(m.customProgramCacheKey().endsWith('|planet')).toBe(true);   // built by the same factory, planet-wired
	});

	it('the hurt flash keeps the band: the variant hurt texture is the plain flash with the band painted again', () => {
		const r = rendererWithZombie();
		r.spawn('siege:zombie', 0, 64, 0, 0);
		const id = r.spawn('siege:zombie', 0, 64, 0, 0, '#ff8a00');
		const [plain, band] = r.variantsOf('siege:zombie');
		expect(plain.hurtTexture).not.toBeNull();
		expect(band.hurtTexture).not.toBeNull();
		const baseTexels = changed(bytes(plain.texture), bytes(band.texture));
		expect(baseTexels.length).toBeGreaterThan(0);
		const hurtDiff = changed(bytes(plain.hurtTexture!), bytes(band.hurtTexture!));
		expect(hurtDiff).toEqual(baseTexels);                      // the flash differs from the plain flash only at the band
		for (const i of hurtDiff) expect(rgbAt(bytes(band.hurtTexture!), i)).toEqual(ORANGE);   // not whitened
		// the other texels are the whitened body
		let some = -1;
		for (let i = 0; i < bytes(band.texture).length / 4; i++) {
			if (!baseTexels.includes(i) && bytes(band.texture)[i * 4 + 3] === 255) { some = i; break; }
		}
		expect(some).toBeGreaterThanOrEqual(0);
		const [rr, gg, bb] = rgbAt(bytes(band.texture), some);
		expect(rgbAt(bytes(band.hurtTexture!), some)).toEqual(hurtRgb(rr, gg, bb));
		// and the mob really swaps to that texture while it flashes
		const scene = (r as unknown as { scene: THREE.Scene }).scene;
		const g = scene.children.filter((c) => c.name.startsWith('mob-'))[1] as THREE.Group;
		r.hurt(id);
		r.update(10, false, same);
		expect(((g.getObjectByName('body') as THREE.Mesh).material as THREE.MeshBasicMaterial).map).toBe(band.hurtTexture);
		r.update(300, false, same);
		expect(((g.getObjectByName('body') as THREE.Mesh).material as THREE.MeshBasicMaterial).map).toBe(band.texture);
	});

	it('dispose frees the variant textures and materials, each once', () => {
		const r = rendererWithZombie();
		for (const c of ['#ff8a00', '#3a5bff']) r.spawn('siege:zombie', 0, 64, 0, 0, c);
		const texs = new Set<THREE.Texture>(), mats = new Set<THREE.Material>();
		for (const v of r.variantsOf('siege:zombie')) { texs.add(v.texture); if (v.hurtTexture) texs.add(v.hurtTexture); }
		for (const m of r.allMaterials()) mats.add(m);
		expect(texs.size).toBe(6);
		expect(mats.size).toBe(6);
		const freed: unknown[] = [];
		for (const o of [...texs, ...mats] as THREE.EventDispatcher<{ dispose: object }>[]) o.addEventListener('dispose', () => freed.push(o));
		r.dispose();
		expect(new Set(freed)).toEqual(new Set([...texs, ...mats]));
		expect(freed).toHaveLength(texs.size + mats.size);
	});

	it('a plain spawn still draws the plain texture, and the plain variant is listed first', () => {
		const r = rendererWithZombie();
		r.spawn('siege:zombie', 0, 64, 0, 0);
		const v = r.variantsOf('siege:zombie');
		expect(v).toHaveLength(1);
		expect(v[0].tint).toBeNull();
		expect(r.variantsOf('nope')).toEqual([]);
	});
});
