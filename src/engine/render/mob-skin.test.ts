import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import type { MobBox } from '../../mods/types';
import { packModel, mobTexture, hurtRgb, MAX_MOB_TEXTURE } from './mob-skin';
import { FACE_ORDER, FACE_CORNERS, faceRects, cornerPx } from './skin-uv';
import { HUMANOID, RUNNER, CRAWLER, BEAM } from './mob-models.fixture';

const isPow2 = (n: number) => n >= 1 && (n & (n - 1)) === 0;
const px = (m: ReturnType<typeof packModel>, x: number, y: number, hurt = false): number[] => {
	const d = (hurt ? m.hurtData! : m.data);
	const k = (y * m.width + x) * 4;
	return [d[k], d[k + 1], d[k + 2], d[k + 3]];
};
const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255, 255];

const flat = (color: number, size: [number, number, number] = [2, 2, 2], role: MobBox['role'] = 'body'): MobBox => ({ role, size, pos: [0, 0, 0], color });

describe('packModel: texture size', () => {
	it('a humanoid, a runner and a crawler each fit a 32x64 power-of-two texture', () => {
		for (const def of [HUMANOID, RUNNER, CRAWLER]) {
			const p = packModel(def.boxes);
			expect(isPow2(p.width) && isPow2(p.height), def.name).toBe(true);
			expect(p.width, def.name).toBeLessThanOrEqual(32);
			expect(p.height, def.name).toBeLessThanOrEqual(64);
		}
	});

	it('all three together still fit one 32x64 texture', () => {
		const p = packModel([...HUMANOID.boxes, ...RUNNER.boxes, ...CRAWLER.boxes]);
		expect(p.width).toBeLessThanOrEqual(32);
		expect(p.height).toBeLessThanOrEqual(64);
		expect(p.data.length).toBe(p.width * p.height * 4);
	});

	it('a model over the texture cap is refused, and so is a box that is not whole', () => {
		expect(MAX_MOB_TEXTURE).toBe(2048);
		expect(packModel([{ ...flat(1), size: [1000, 1, 1], marks: [{ face: 'top', rect: [0, 0, 1, 1], color: 2 }] }]).width).toBe(2048); // 2002 wide: the last that fits
		expect(() => packModel([{ ...flat(1), size: [2048, 1, 1], marks: [{ face: 'top', rect: [0, 0, 1, 1], color: 2 }] }])).toThrow(/do not fit/);
		expect(() => packModel([flat(1, [1.5, 1, 1])])).toThrow(/whole numbers/);
		expect(() => packModel([flat(1, [0, 1, 1])])).toThrow(/whole numbers/);
	});

	it('lays three plain colours out square, not in a strip', () => {
		const p = packModel([flat(1), flat(2), flat(3)]);
		expect([p.width, p.height]).toEqual([2, 2]);
	});

	it('takes the width that gives the smallest texture, not the first that fits', () => {
		// Nets 10x7, 14x7, 12x7 and 20x7: in a 32-wide strip they need 32x32, in a 64-wide strip 64x8.
		const p = packModel([[1, 4, 3], [4, 4, 3], [3, 4, 3], [5, 2, 5]].map(([w, h, d], i) => ({ ...flat(i + 1, [w, h, d]), accent: 9 })));
		expect([p.width, p.height]).toEqual([64, 8]);
	});

	it('is deterministic', () => {
		const a = packModel(HUMANOID.boxes), b = packModel(HUMANOID.boxes);
		expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
		expect(a.rects).toEqual(b.rects);
	});
});

describe('packModel: one texel for a plain box', () => {
	it('boxes with no marks and no accent use one texel, whatever their size', () => {
		const p = packModel([flat(0xaa0000, [2, 2, 2]), flat(0xaa0000, [4, 384, 4]), flat(0xaa0000, [16, 2, 4], 'legL')]);
		expect(p.width * p.height).toBe(1);
		expect(p.rects).toHaveLength(1);
		expect(p.flat).toEqual([true]);
		expect(px(p, 0, 0)).toEqual(rgb(0xaa0000));
		for (const uv of p.uvs) for (let i = 0; i < 48; i++) expect(uv[i]).toBe(0.5);
	});

	it('a second colour is a second texel, not a net', () => {
		const p = packModel([flat(1), flat(2), flat(1)]);
		expect(p.width * p.height).toBe(2);
		expect(p.rects).toHaveLength(2);
		expect(p.rectOf).toEqual([0, 1, 0]);
	});

	it('an accent or a mark makes a real net', () => {
		const withAccent = packModel([{ ...flat(1, [4, 4, 4]), accent: 2 }]);
		expect(withAccent.flat).toEqual([false]);
		expect(withAccent.rects[0]).toMatchObject({ w: 16, h: 8 });
		const withMark = packModel([{ ...flat(1, [4, 4, 4]), marks: [{ face: 'front', rect: [0, 0, 1, 1], color: 2 }] }]);
		expect(withMark.flat).toEqual([false]);
	});

	it('the 24-block beam is a few texels, not a net', () => {
		const p = packModel(BEAM.boxes);
		expect(p.width * p.height).toBe(1);
		expect(p.hurtData).toBeNull();
	});

	it('the flat humanoid parts (body, legs) are texels while the head and arms are nets', () => {
		const p = packModel(HUMANOID.boxes);
		expect(p.rectOf.map((r) => p.flat[r])).toEqual([false, true, false, false, true, true]);
	});
});

describe('packModel: sharing', () => {
	it('equal boxes share a rect and one uv array; any difference splits them', () => {
		const p = packModel(HUMANOID.boxes);
		expect(p.rectOf[2]).toBe(p.rectOf[3]);
		expect(p.uvs[2]).toBe(p.uvs[3]);
		const base: MobBox = { ...flat(1, [4, 4, 4]), accent: 3 };
		const rects = (...bs: MobBox[]) => new Set(packModel(bs).rectOf).size;
		expect(rects(base, { ...base })).toBe(1);
		expect(rects(base, { ...base, size: [4, 4, 5] })).toBe(2);
		expect(rects(base, { ...base, color: 2 })).toBe(2);
		expect(rects(base, { ...base, accent: 4 })).toBe(2);
		expect(rects(base, { ...base, marks: [{ face: 'top', rect: [0, 0, 1, 1], color: 9 }] })).toBe(2);
		expect(rects(base, { ...base, role: 'static' })).toBe(2);
	});
});

describe('packModel: painting', () => {
	// A 4x2x3 box with a net at a known place: marks must land in the right face rect.
	const box: MobBox = {
		role: 'body', size: [4, 2, 3], pos: [0, 0, 0], color: 0x101010, accent: 0x202020,
		marks: [
			{ face: 'front', rect: [1, 0, 2, 1], color: 0xff0000 },
			{ face: 'top', rect: [0, 0, 1, 1], color: 0x00ff00 },
			{ face: 'side', rect: [0, 1, 1, 1], color: 0x0000ff },
		],
	};
	const p = packModel([box]);
	const r = faceRects(p.rects[0].x, p.rects[0].y, 4, 2, 3);

	it('paints the base, the accent on top and bottom, and the marks on their faces', () => {
		expect(px(p, r.back.x, r.back.y)).toEqual(rgb(0x101010));
		expect(px(p, r.bottom.x + 1, r.bottom.y + 1)).toEqual(rgb(0x202020));
		expect(px(p, r.top.x + 1, r.top.y + 1)).toEqual(rgb(0x202020));
		expect(px(p, r.top.x, r.top.y)).toEqual(rgb(0x00ff00));
		expect(px(p, r.front.x + 1, r.front.y)).toEqual(rgb(0xff0000));
		expect(px(p, r.front.x + 2, r.front.y)).toEqual(rgb(0xff0000));
		expect(px(p, r.front.x, r.front.y)).toEqual(rgb(0x101010));
		// 'side' = both side faces
		expect(px(p, r.left.x, r.left.y + 1)).toEqual(rgb(0x0000ff));
		expect(px(p, r.right.x, r.right.y + 1)).toEqual(rgb(0x0000ff));
		expect(px(p, r.back.x, r.back.y + 1)).toEqual(rgb(0x101010));
	});

	it('a back mark lands on the back face only', () => {
		const q = packModel([{ ...box, marks: [{ face: 'back', rect: [2, 1, 1, 1], color: 0xff00ff }] }]);
		const f = faceRects(q.rects[0].x, q.rects[0].y, 4, 2, 3);
		expect(px(q, f.back.x + 2, f.back.y + 1)).toEqual(rgb(0xff00ff));
		expect(px(q, f.back.x, f.back.y)).toEqual(rgb(0x101010));
		expect(px(q, f.front.x + 2, f.front.y + 1)).toEqual(rgb(0x101010));
	});

	it('clips a mark to its face', () => {
		const q = packModel([{ ...box, marks: [{ face: 'front', rect: [3, 1, 9, 9], color: 0xff0000 }] }]);
		const f = faceRects(q.rects[0].x, q.rects[0].y, 4, 2, 3).front;
		expect(px(q, f.x + 3, f.y + 1)).toEqual(rgb(0xff0000));
		const right = faceRects(q.rects[0].x, q.rects[0].y, 4, 2, 3).left;
		expect(px(q, right.x, right.y + 1)).toEqual(rgb(0x101010)); // nothing leaked past the front face
	});

	it('the uvs put the front face corners on the front rect, as the player skins do', () => {
		const front = FACE_ORDER.indexOf('front');
		FACE_CORNERS.front.forEach((corner, k) => {
			const [cx, cy] = cornerPx(r.front, corner);
			expect(p.uvs[0][(front * 4 + k) * 2]).toBeCloseTo(cx / p.width, 6);
			expect(p.uvs[0][(front * 4 + k) * 2 + 1]).toBeCloseTo(cy / p.height, 6);
		});
		// and a texel of the top face in the uv square reads the top colour
		const top = FACE_ORDER.indexOf('top');
		const k = FACE_CORNERS.top.indexOf('TL');
		const u = p.uvs[0][(top * 4 + k) * 2] * p.width, v = p.uvs[0][(top * 4 + k) * 2 + 1] * p.height;
		expect([u, v]).toEqual([r.top.x, r.top.y]);
	});
});

describe('packModel: the hurt texture', () => {
	const lum = (d: Uint8Array, k: number) => 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
	/** Mean luminance over the used texels of a packed model (alpha 255). */
	const mean = (d: Uint8Array) => { let sum = 0, n = 0; for (let k = 0; k < d.length; k += 4) if (d[k + 3] === 255) { sum += lum(d, k); n++; } return sum / n; };

	it('is a whitened copy of the same layout: every texel moves most of the way to white, so it is brighter than the mob', () => {
		const p = packModel(HUMANOID.boxes);
		expect(p.hurtData).not.toBeNull();
		expect(p.hurtData!.length).toBe(p.data.length);
		for (let y = 0; y < p.height; y++) {
			for (let x = 0; x < p.width; x++) {
				const n = px(p, x, y), h = px(p, x, y, true);
				if (n[3] === 0) continue; // an unused texel
				expect(h).toEqual([...hurtRgb(n[0], n[1], n[2]), 255]);
				for (let c = 0; c < 3; c++) {
					expect(h[c], `channel ${c} at ${x},${y} is not darker`).toBeGreaterThanOrEqual(n[c]);
					expect(h[c], `channel ${c} at ${x},${y} is at least half way to white`).toBeGreaterThanOrEqual(n[c] + (255 - n[c]) / 2);
				}
			}
		}
	});

	it('is brighter than the mob for every model, the red runner too (the old red shift was invisible on red)', () => {
		for (const def of [HUMANOID, RUNNER, CRAWLER]) {
			const p = packModel(def.boxes);
			expect(mean(p.hurtData!), def.name).toBeGreaterThan(mean(p.data) + 40);
		}
		// The red runner: its hurt red channel did not move before (red 200 -> 250 of 255); now green and blue come up too.
		const [r, g, b] = hurtRgb(0xc9, 0x4a, 0x3a);
		expect(g).toBeGreaterThan(0xc9 * 0.7);
		expect(b).toBeGreaterThan(0xc9 * 0.7);
		expect(r).toBeGreaterThan(0xc9);
	});

	it('a green stays light and green-ish, never red or brown, and white stays white', () => {
		const [r, g, b] = hurtRgb(0x6f, 0xbf, 0x5a);
		expect(g).toBeGreaterThanOrEqual(r);
		expect(g).toBeGreaterThanOrEqual(b);
		expect(r).toBeGreaterThan(0x6f);
		expect(hurtRgb(255, 255, 255)).toEqual([255, 255, 255]);
	});

	it('static boxes never flash: their texels are copied unchanged; a model of only static boxes has no hurt texture', () => {
		const p = packModel([flat(0x40c040, [2, 2, 2], 'body'), flat(0x4040c0, [2, 2, 2], 'static')]);
		expect(p.hurtData).not.toBeNull();
		const staticRect = p.rects[p.rectOf[1]], movingRect = p.rects[p.rectOf[0]];
		expect(px(p, staticRect.x, staticRect.y, true)).toEqual(rgb(0x4040c0));
		expect(px(p, movingRect.x, movingRect.y, true)).not.toEqual(rgb(0x40c040));
		expect(packModel([flat(1, [2, 2, 2], 'static'), flat(2, [2, 2, 2], 'static')]).hurtData).toBeNull();
	});
});

describe('mobTexture', () => {
	it('is nearest, unmipped, sRGB and unflipped', () => {
		const p = packModel(HUMANOID.boxes);
		const t = mobTexture(p.data, p.width, p.height);
		expect(t.magFilter).toBe(THREE.NearestFilter);
		expect(t.minFilter).toBe(THREE.NearestFilter);
		expect(t.generateMipmaps).toBe(false);
		expect(t.colorSpace).toBe(THREE.SRGBColorSpace);
		expect(t.flipY).toBe(false);
		expect(t.image.width).toBe(p.width);
		expect(t.image.height).toBe(p.height);
		expect(t.image.data).toBe(p.data);
	});
});
