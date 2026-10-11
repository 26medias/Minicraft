import { describe, it, expect } from 'vitest';
import pack from './pack';
import { defenceDefs, DEFENCE_BLOCKS } from './defences';
import { mobDefs } from './mobs';
import { siegeModels, siegeProjectiles, GATE } from './models';
import { SOUND, siegeSounds } from './sounds';
import { DEFAULT_TUNING } from './tuning';
import { packModel } from '../../src/engine/render/mob-skin';
import { faceRects } from '../../src/engine/render/skin-uv';

const model = (name: string) => pack.mobModels.find((m) => m.name === name)!;
/** Lowest and highest point of a model in blocks, by the bottom-centre convention of models.ts. */
const span = (name: string) => {
	const m = model(name);
	const lo = Math.min(...m.boxes.map((b) => b.pos[1]));
	const hi = Math.max(...m.boxes.map((b) => b.pos[1] + b.size[1]));
	return { lo: (lo * m.scale) / 16, hi: (hi * m.scale) / 16 };
};

describe('mob models (spec B 4 and 5.3)', () => {
	it('the pack has zombie, runner, crawler and the gate', () => {
		expect(pack.mobModels.map((m) => m.name)).toEqual(['zombie', 'runner', 'crawler', 'gate']);
		expect(siegeModels()).toHaveLength(4);
	});

	it('the zombie and the runner are humanoids with a head that has eyes; the zombie is green, the runner red', () => {
		const [z, r] = [model('zombie'), model('runner')];
		for (const m of [z, r]) {
			expect(m.boxes.map((b) => b.role).sort()).toEqual(['armL', 'armR', 'body', 'head', 'legL', 'legR']);
			const head = m.boxes.find((b) => b.role === 'head')!;
			expect((head.marks ?? []).filter((k) => k.face === 'front').length).toBeGreaterThanOrEqual(2);
		}
		const skin = (m: typeof z) => m.boxes.find((b) => b.role === 'head')!.color;
		const g = (c: number) => (c >> 8) & 255, rd = (c: number) => (c >> 16) & 255, b = (c: number) => c & 255;
		expect(g(skin(z))).toBeGreaterThan(rd(skin(z)));
		expect(g(skin(z))).toBeGreaterThan(b(skin(z)));
		expect(rd(skin(r))).toBeGreaterThan(g(skin(r)) * 1.5);
		expect(rd(skin(r))).toBeGreaterThan(b(skin(r)) * 1.5);
	});

	it('the zombie eyes are dark squares with a white shine pixel each (not hollow holes); the brow stays', () => {
		const marks = model('zombie').boxes.find((b) => b.role === 'head')!.marks!.filter((k) => k.face === 'front');
		const white = (c: number) => ((c >> 16) & 255) >= 0xe0 && ((c >> 8) & 255) >= 0xe0 && (c & 255) >= 0xe0;
		const shines = marks.filter((k) => white(k.color)), eyes = marks.filter((k) => k.color === 0x101010);
		expect(eyes).toHaveLength(2);
		for (const e of eyes) {
			// A white mark inside the eye, one pixel big, painted AFTER the eye (a later mark paints over an earlier one), and the eye is not all white.
			const [ex, ey, ew, eh] = e.rect;
			const shine = shines.find((k) => k.rect[0] >= ex && k.rect[1] >= ey && k.rect[0] + k.rect[2] <= ex + ew && k.rect[1] + k.rect[3] <= ey + eh);
			expect(shine, `eye at ${ex},${ey}`).toBeDefined();
			expect(marks.indexOf(shine!), `shine of the eye at ${ex},${ey} is painted after it`).toBeGreaterThan(marks.indexOf(e));
			expect(shine!.rect[2] * shine!.rect[3], 'a pixel or two, not the whole eye').toBeLessThan(ew * eh);
		}
		expect(marks.some((k) => k.rect[1] >= 6)).toBe(true); // the brow row is still there
	});

	it('the crawler is a beetle: a body, a head and six legs leg0..leg5, purple, and the two tripods are on opposite corners', () => {
		const c = model('crawler');
		expect(c.boxes.map((b) => b.role).sort()).toEqual(['body', 'head', 'leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5']);
		const body = c.boxes.find((x) => x.role === 'body')!;
		expect((body.color >> 16) & 255).toBeGreaterThan((body.color >> 8) & 255);
		expect(body.color & 255).toBeGreaterThan((body.color >> 8) & 255);
		// A tripod walks on a front leg of one side, the middle leg of the other, the back leg of the first side.
		const legs = Object.fromEntries(c.boxes.filter((x) => x.role.startsWith('leg')).map((x) => [x.role, [Math.sign(x.pos[0]), x.pos[2]]]));
		for (const set of [['leg0', 'leg2', 'leg4'], ['leg1', 'leg3', 'leg5']]) {
			const sides = set.map((n) => legs[n][0]);
			expect(sides).toEqual([sides[0], -sides[0], sides[0]]);
			expect(set.map((n) => legs[n][1])).toEqual([-4, 0, 4]);
		}
	});

	it('the crawler is big enough to see in the grass (about 0.9 block) and has bright yellow back spots', () => {
		expect(span('crawler').hi).toBeGreaterThanOrEqual(0.85);
		expect(span('crawler').hi).toBeLessThanOrEqual(0.95);
		const spots = model('crawler').boxes.find((b) => b.role === 'body')!.marks!.filter((k) => k.face === 'top');
		expect(spots.length).toBeGreaterThanOrEqual(3);
		for (const k of spots) {
			const [r, g, b] = [(k.color >> 16) & 255, (k.color >> 8) & 255, k.color & 255];
			expect(r, 'red').toBeGreaterThan(220);
			expect(g, 'green').toBeGreaterThan(200);
			expect(b, 'blue (yellow has little)').toBeLessThan(100);
			expect(k.rect[2] * k.rect[3], 'a spot of at least 6 px').toBeGreaterThanOrEqual(6);
		}
	});

	it('the cells in the tuning match the drawn height: every mob needs ceil(height in blocks) cells', () => {
		// The model and the tuning are two numbers for one fact; this keeps them equal when one moves.
		for (const m of mobDefs(DEFAULT_TUNING)) expect(m.height, m.name).toBe(Math.ceil(span(m.model).hi - 1e-9));
	});

	it('stands on the ground and fits its cells: humanoids two cells, the crawler one', () => {
		// Catches a model floating or taller than the cells the navigator gives it.
		for (const n of ['zombie', 'runner']) { expect(span(n).lo).toBe(0); expect(span(n).hi).toBeLessThanOrEqual(2); expect(span(n).hi).toBeGreaterThan(1.5); }
		expect(span('crawler').lo).toBe(0);
		expect(span('crawler').hi).toBeLessThanOrEqual(1);
	});

	/** The look of the gate (an end-portal style arch): dark stone-green frame, glowing eyes, a black-teal doorway with pale stars, a bright beam. */
	describe('the gate', () => {
		const g = model(GATE);
		const lum = (c: number) => 0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255);
		const beam = g.boxes.find((b) => b.size[1] === 384)!;
		const pillars = g.boxes.filter((b) => b.size[1] >= 40 && b.size[1] < 384 && b.size[2] > 2);
		const panel = g.boxes.find((b) => b.size[2] <= 2 && b.size[0] >= 32 && b.size[1] >= 32)!;
		const packed = packModel(g.boxes);
		/** Mean luminance of one face of a box (face-local px), read from the packed texture, so a mark that is clipped or missing shows. */
		const face = (b: (typeof g.boxes)[number], f: 'front' | 'back'): { mean: number; bright: number; px: number } => {
			const r = packed.rects[packed.rectOf[g.boxes.indexOf(b)]];
			const [w, h, d] = b.size;
			const fr = faceRects(r.x, r.y, w, h, d)[f];
			let sum = 0, bright = 0;
			for (let y = fr.y; y < fr.y + fr.h; y++) for (let x = fr.x; x < fr.x + fr.w; x++) {
				const k = (y * packed.width + x) * 4;
				const l = 0.2126 * packed.data[k] + 0.7152 * packed.data[k + 1] + 0.0722 * packed.data[k + 2];
				sum += l;
				if (l > 150) bright++;
			}
			return { mean: sum / (fr.w * fr.h), bright, px: fr.w * fr.h };
		};

		it('is the model "gate", at most 10 boxes, all static, seen through the fog, and has no hurt look', () => {
			expect(GATE).toBe('gate');
			expect(g.boxes.length).toBeLessThanOrEqual(10);
			expect(g.boxes.every((b) => b.role === 'static')).toBe(true);
			expect(g.fog).toBe(false);
			expect(packed.hurtData).toBeNull();
			// The draw budget of the pack check (20 x the biggest mob model + 3 x gate boxes <= 260) still holds.
			const biggest = Math.max(...pack.mobModels.filter((m) => m.name !== GATE).map((m) => m.boxes.length));
			expect(20 * biggest + 3 * g.boxes.length).toBeLessThanOrEqual(260);
		});

		it('has one beam, 6/16 block wide and 24 blocks tall, bright and flat (a texel, not a net)', () => {
			expect(g.boxes.filter((b) => b.size[1] === 384)).toHaveLength(1);
			expect(beam.size).toEqual([6, 384, 6]);
			expect(span(GATE).hi).toBe(24);
			expect(beam.marks === undefined && beam.accent === undefined).toBe(true);
			expect(lum(beam.color), 'the beam is bright').toBeGreaterThan(180);
		});

		it('wears the owner colour on the beam: the beam is box 0 and shares its colour with no other flat box', () => {
			// The owner band of a tinted gate paints box 0 (a gate has no body box). The beam is that box, so the whole beam takes the owner colour.
			expect(g.boxes[0]).toBe(beam);
			const flatColours = g.boxes.filter((b) => b.marks === undefined && b.accent === undefined).map((b) => b.color);
			expect(flatColours.filter((c) => c === beam.color)).toHaveLength(1);
		});

		it('has a dark stone-green frame, darker than the beam and the eyes', () => {
			const frame = g.boxes.filter((b) => b !== beam && b !== panel);
			expect(frame.length).toBeGreaterThanOrEqual(5);
			for (const b of frame) {
				const [r, gr, bl] = [(b.color >> 16) & 255, (b.color >> 8) & 255, b.color & 255];
				expect(lum(b.color), `frame box ${b.color.toString(16)} is dark`).toBeLessThan(80);
				expect(lum(b.color), 'and well under the beam').toBeLessThan(lum(beam.color) / 2);
				expect(gr, 'green stone: green over red').toBeGreaterThan(r);
				expect(gr, 'green stone: green over blue').toBeGreaterThan(bl);
			}
			// What is drawn on the pillars is dark too (the mean of the whole face, eye included), and the eye is bright.
			expect(pillars).toHaveLength(2);
			for (const p of pillars) for (const f of ['front', 'back'] as const) {
				const s = face(p, f);
				expect(s.mean, `pillar ${f} is dark on the whole`).toBeLessThan(90);
				expect(s.bright, `pillar ${f} has a bright eye of at least 16 px`).toBeGreaterThanOrEqual(16);
				expect(s.bright / s.px, `pillar ${f}: the eye is a small part of the face`).toBeLessThan(0.2);
			}
		});

		it('has a dark teal doorway with pale star specks on both sides', () => {
			const [r, gr, bl] = [(panel.color >> 16) & 255, (panel.color >> 8) & 255, panel.color & 255];
			expect(lum(panel.color)).toBeLessThan(30);
			expect(bl).toBeGreaterThan(r);
			expect(gr).toBeGreaterThan(r);
			for (const f of ['front', 'back'] as const) {
				const s = face(panel, f);
				expect(s.mean, `doorway ${f}: dark`).toBeLessThan(45);
				expect(s.mean, `doorway ${f}: darker than the beam`).toBeLessThan(lum(beam.color) / 3);
				const stars = (panel.marks ?? []).filter((k) => k.face === f && lum(k.color) > 180);
				expect(stars.length, `doorway ${f}: a few star specks, not a crowd`).toBeGreaterThanOrEqual(4);
				expect(stars.length).toBeLessThanOrEqual(24);
				expect(s.bright / s.px, `doorway ${f}: the stars are a few px`).toBeLessThan(0.03);
			}
		});

		it('keeps the footprint: an arch at least 4 blocks across and 4 tall, and a doorway between the pillars that nothing but the thin surface fills', () => {
			const outer = Math.max(...pillars.map((p) => p.pos[0] + p.size[0] / 2)) - Math.min(...pillars.map((p) => p.pos[0] - p.size[0] / 2));
			expect(outer / 16).toBeGreaterThanOrEqual(4);
			const archTop = Math.max(...g.boxes.filter((b) => b.size[1] < 384).map((b) => b.pos[1] + b.size[1]));
			expect(archTop / 16).toBeGreaterThanOrEqual(4);
			const inner = Math.max(...pillars.map((p) => Math.min(Math.abs(p.pos[0] - p.size[0] / 2), Math.abs(p.pos[0] + p.size[0] / 2))));
			expect(inner * 2 / 16, 'the opening is at least 2 blocks wide').toBeGreaterThanOrEqual(2);
			for (const b of g.boxes) {
				if (b === beam || b === panel || pillars.includes(b)) continue;
				const inDoor = Math.abs(b.pos[0]) + b.size[0] / 2 <= inner && b.pos[1] < 56 && b.pos[1] + b.size[1] > 8;
				expect(inDoor, `box ${b.size.join('x')} must not fill the doorway`).toBe(false);
			}
			expect(panel.size[2], 'the surface is thin').toBeLessThanOrEqual(2);
			expect(panel.size[0] / 2, 'and sits between the pillars').toBeLessThanOrEqual(inner);
		});

		it('is drawn on both sides, with every mark inside its face, and stays small', () => {
			for (const b of [...pillars, panel]) {
				for (const f of ['front', 'back'] as const) expect((b.marks ?? []).some((k) => k.face === f), `${b.size.join('x')} has a ${f} mark`).toBe(true);
			}
			for (const b of g.boxes) {
				const [w, h, d] = b.size;
				const dims = { front: [w, h], back: [w, h], top: [w, d], side: [d, h] } as const;
				for (const k of b.marks ?? []) {
					const [fw, fh] = dims[k.face];
					expect(k.rect[2] > 0 && k.rect[3] > 0, 'a mark has an area').toBe(true);
					expect(k.rect[0] + k.rect[2] <= fw && k.rect[1] + k.rect[3] <= fh, `a ${k.face} mark ${k.rect.join(',')} of ${b.size.join('x')} is inside its face`).toBe(true);
				}
			}
			// The whole gate is one small texture: a few thousand texels and about a thousand marks.
			expect(packed.width * packed.height).toBeLessThanOrEqual(256 * 256);
			expect(g.boxes.reduce((n, b) => n + (b.marks?.length ?? 0), 0)).toBeLessThanOrEqual(1000);
		});
	});

	it('the hurt flash of the real models (the red runner too) is brighter than the mob, and the gate has none', () => {
		const mean = (d: Uint8Array) => { let sum = 0, n = 0; for (let k = 0; k < d.length; k += 4) if (d[k + 3] === 255) { sum += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]; n++; } return sum / n; };
		for (const n of ['zombie', 'runner', 'crawler']) {
			const p = packModel(model(n).boxes);
			expect(mean(p.hurtData!), n).toBeGreaterThan(mean(p.data) + 40);
		}
		expect(packModel(model(GATE).boxes).hurtData).toBeNull();
	});

	it('every box is a whole-unit box and every centred box has whole bounds', () => {
		for (const m of siegeModels()) for (const b of m.boxes) {
			expect(b.size.every(Number.isInteger)).toBe(true);
			expect(b.pos.every(Number.isInteger)).toBe(true);
			expect(b.size[0] % 2).toBe(0);
			expect(b.size[2] % 2).toBe(0);
		}
	});
});

describe('projectiles and sounds (spec B 5.4)', () => {
	it('has exactly pebble (warm, 0.2), berry (red, 0.22) and ball (light, 0.3), all big enough to follow and glowing', () => {
		expect(siegeProjectiles().map((p) => [p.name, p.size])).toEqual([['pebble', 0.2], ['berry', 0.22], ['ball', 0.3]]);
		const row = (n: string) => pack.projectiles.find((p) => p.name === n)!;
		const lum = (c: number) => 0.3 * ((c >> 16) & 255) + 0.59 * ((c >> 8) & 255) + 0.11 * (c & 255);
		for (const p of pack.projectiles) {
			expect(p.size, p.name).toBeGreaterThanOrEqual(0.2);
			expect(p.size, p.name).toBeLessThanOrEqual(0.35);
		}
		expect(row('berry').glow).toBe(true);
		expect(row('ball').glow).toBe(true);
		expect(row('pebble').glow).toBe(true);
		const col = (n: string) => row(n).color;
		const [r, g, b] = [(col('berry') >> 16) & 255, (col('berry') >> 8) & 255, col('berry') & 255];
		expect(r).toBeGreaterThan(g * 3);
		expect(r).toBeGreaterThan(b * 2);
		// The pebble is warm and bright (grey vanishes on grey stone); the ball is light (dark vanishes on dark grass and in shade).
		const pb = col('pebble');
		expect((pb >> 16) & 255).toBeGreaterThan((pb & 255) + 40);
		expect(lum(pb)).toBeGreaterThan(180);
		expect(lum(col('ball'))).toBeGreaterThan(160);
	});

	it('has the six sounds of the spec and the horn is two low sawtooth notes in 0.6 s', () => {
		expect(siegeSounds().map((s) => s.name)).toEqual(['siege_horn', 'siege_fanfare', 'shot', 'mob_hit', 'mob_pop', 'treasure_lost']);
		expect(Object.values(SOUND).sort()).toEqual(siegeSounds().map((s) => s.name).sort());
		const horn = pack.sounds.find((s) => s.name === 'siege_horn')!;
		expect(horn.segments.map((s) => s.wave)).toEqual(['sawtooth', 'sawtooth']);
		expect(Math.max(...horn.segments.map((s) => (s.delay ?? 0) + s.dur))).toBeCloseTo(0.6, 2);
		for (const s of horn.segments) expect(s.f0).toBeLessThanOrEqual(150);
	});

	it('the fanfare is four rising notes, the hit is quiet, and the lost sound is one short neutral low note', () => {
		const get = (n: string) => pack.sounds.find((s) => s.name === n)!;
		const fan = get('siege_fanfare').segments;
		expect(fan).toHaveLength(4);
		expect(fan.map((s) => s.f0)).toEqual([...fan.map((s) => s.f0)].sort((a, b) => a - b));
		expect(new Set(fan.map((s) => s.f0)).size).toBe(4);
		expect(Math.max(...get('mob_hit').segments.map((s) => s.gain))).toBeLessThanOrEqual(0.15);
		const lost = get('treasure_lost').segments;
		// Neutral: one note, low, short, and no big fall (a big fall sounds like a sad trombone).
		expect(lost).toHaveLength(1);
		expect(lost[0].f0).toBeLessThanOrEqual(220);
		expect(lost[0].dur).toBeLessThanOrEqual(0.5);
		expect(lost[0].f0 / (lost[0].f1 ?? lost[0].f0)).toBeLessThanOrEqual(1.4);
		// The shot is a noise tick and a falling tone; the pop rises.
		expect(get('shot').segments.map((s) => s.wave)).toEqual(['noise', 'sine']);
		const pop = get('mob_pop').segments[0];
		expect(pop.f1!).toBeGreaterThan(pop.f0);
	});
});

describe('mobs.ts and defences.ts as data (spec B 5.2 and 5.3)', () => {
	it('the mobs are the table of 5.3', () => {
		const rows = mobDefs(DEFAULT_TUNING).map((m) => [m.name, m.model, m.move, m.hp, m.speed, m.fromLevel, m.weight, m.drop.item, m.height]);
		expect(rows).toEqual([
			['zombie', 'zombie', 'walker', 10, 1.4, 1, 10, 'bone', 2],
			['runner', 'runner', 'walker', 8, 2.4, 2, 6, 'bone', 2],
			['crawler', 'crawler', 'climber', 12, 2.0, 2, 5, 'string', 1],
		]);
		for (const m of mobDefs(DEFAULT_TUNING)) expect(pack.blocks.some((b) => b.name === m.drop.item && b.itemOnly), m.name).toBe(true);
	});

	it('the defences are the table of 5.2 and each is a tracked block of the pack', () => {
		const d = Object.fromEntries(defenceDefs(DEFAULT_TUNING).map((x) => [x.block, x]));
		expect([...DEFENCE_BLOCKS].sort()).toEqual([...pack.trackedBlocks!].sort());
		expect(d.pebble_shooter).toMatchObject({ trigger: { kind: 'sight', range: 12, coneDeg: 150, vertical: 2 }, aim: { kind: 'fixed' }, payload: { kind: 'projectile', damage: 3, speed: 13.5, look: 'pebble' }, rate: 60, ammo: 120 });
		expect(d.berry_turret).toMatchObject({ trigger: { kind: 'distance', range: 10, needLine: false }, aim: { kind: 'auto' }, payload: { damage: 2, speed: 16.5, look: 'berry' }, rate: 50, ammo: 100 });
		expect(d.pop_mine).toMatchObject({ trigger: { kind: 'touch' }, aim: { kind: 'none' }, payload: { kind: 'blast', radius: 2.5, damage: 20, selfDestruct: true }, rate: 0, ammo: 1 });
		expect(d.arc_cannon).toMatchObject({ trigger: { kind: 'distance', range: 16, needLine: false }, aim: { kind: 'auto' }, payload: { damage: 6, splash: 2, arc: 4, look: 'ball' }, rate: 15, ammo: 40 });
		expect(d.big_berry_turret).toMatchObject({ trigger: { kind: 'distance', range: 12, needLine: true }, payload: { damage: 4, speed: 18, look: 'berry' }, rate: 90, ammo: 200 });
		for (const x of Object.values(d)) expect(x.targets).toEqual(['ground']);
	});

	it('a tuning override reaches the rows (the rows are built from the tuning, not typed twice)', () => {
		const t = structuredClone(DEFAULT_TUNING);
		t.defences.berry_turret.damage = 9;
		t.mobs.zombie.hp = 77;
		expect(defenceDefs(t).find((x) => x.block === 'berry_turret')!.payload).toMatchObject({ damage: 9 });
		expect(mobDefs(t)[0].hp).toBe(77);
	});
});
