import { describe, it, expect } from 'vitest';
import pack from './pack';
import { defenceDefs, DEFENCE_BLOCKS } from './defences';
import { mobDefs } from './mobs';
import { siegeModels, siegeProjectiles, GATE } from './models';
import { SOUND, siegeSounds } from './sounds';
import { DEFAULT_TUNING } from './tuning';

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

	it('stands on the ground and fits its cells: humanoids two cells, the crawler one', () => {
		// Catches a model floating or taller than the cells the navigator gives it.
		for (const n of ['zombie', 'runner']) { expect(span(n).lo).toBe(0); expect(span(n).hi).toBeLessThanOrEqual(2); expect(span(n).hi).toBeGreaterThan(1.5); }
		expect(span('crawler').lo).toBe(0);
		expect(span('crawler').hi).toBeLessThanOrEqual(1);
	});

	it('the gate is an arch of at most 10 boxes with a thin beam 24 blocks tall, all static, bright purple, seen through fog', () => {
		const g = model(GATE);
		expect(GATE).toBe('gate');
		expect(g.boxes.length).toBeLessThanOrEqual(10);
		expect(g.boxes.every((b) => b.role === 'static')).toBe(true);
		expect(g.fog).toBe(false);
		const beam = g.boxes.find((b) => b.size[1] === 384)!;
		expect(beam.size[0]).toBeLessThanOrEqual(2);
		expect(beam.size[2]).toBeLessThanOrEqual(2);
		expect(span(GATE).hi).toBe(24);
		for (const b of g.boxes) {
			const [r, gr, bl] = [(b.color >> 16) & 255, (b.color >> 8) & 255, b.color & 255];
			expect(bl, `box ${b.color.toString(16)}`).toBeGreaterThan(gr + 60);
			expect(r, `box ${b.color.toString(16)}`).toBeGreaterThan(gr + 20);
		}
		// Flat boxes (no marks, no accent) cost one texel each: the beam must not ask for a net.
		for (const b of g.boxes) expect(b.marks === undefined && b.accent === undefined).toBe(true);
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
	it('has exactly pebble (grey 0.12), berry (red 0.14) and ball (dark 0.22)', () => {
		expect(siegeProjectiles().map((p) => [p.name, p.size])).toEqual([['pebble', 0.12], ['berry', 0.14], ['ball', 0.22]]);
		const col = (n: string) => pack.projectiles.find((p) => p.name === n)!.color;
		const [r, g, b] = [(col('berry') >> 16) & 255, (col('berry') >> 8) & 255, col('berry') & 255];
		expect(r).toBeGreaterThan(g * 3);
		expect(r).toBeGreaterThan(b * 2);
		const grey = col('pebble');
		expect(Math.abs(((grey >> 16) & 255) - (grey & 255))).toBeLessThan(8);
		expect(col('ball') & 255).toBeLessThan(100);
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
		expect(d.pebble_shooter).toMatchObject({ trigger: { kind: 'sight', range: 12, coneDeg: 35, vertical: 2 }, aim: { kind: 'fixed' }, payload: { kind: 'projectile', damage: 3, speed: 18, look: 'pebble' }, rate: 60, ammo: 120 });
		expect(d.berry_turret).toMatchObject({ trigger: { kind: 'distance', range: 8, needLine: true }, aim: { kind: 'auto' }, payload: { damage: 2, speed: 22, look: 'berry' }, rate: 50, ammo: 100 });
		expect(d.pop_mine).toMatchObject({ trigger: { kind: 'touch' }, aim: { kind: 'none' }, payload: { kind: 'blast', radius: 2.5, damage: 20, selfDestruct: true }, rate: 0, ammo: 1 });
		expect(d.arc_cannon).toMatchObject({ trigger: { kind: 'distance', range: 16, needLine: false }, aim: { kind: 'auto' }, payload: { damage: 6, splash: 2, arc: 4, look: 'ball' }, rate: 15, ammo: 40 });
		expect(d.big_berry_turret).toMatchObject({ trigger: { kind: 'distance', range: 12, needLine: true }, payload: { damage: 4, speed: 24, look: 'berry' }, rate: 90, ammo: 200 });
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
