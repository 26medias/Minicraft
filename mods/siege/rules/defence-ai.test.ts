// Treasure Siege B4b-B: the defences (spec B section 8, tests of section 10.3) on the fake host, with the real siege blocks.
// The rules under test run inside a pack whose `rules()` builds a MobBook and createDefences; `fake.step()` is the only clock.
import { describe, it, expect } from 'vitest';
import siege from '../pack';
import { createFakeHost, type FakeHost } from '../../../src/mods/host-fake';
import type { ModsState } from '../../../src/mods/host-browser';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { variantId } from '../../../src/mods/variants';
import type { BlockEdit, ModApi, PackDef } from '../../../src/mods/types';
import { lintKidString } from '../../../src/ui/kid-strings';
import { defenceDefs, type DefenceDef } from '../defences';
import { mobDefs, type MobDef } from '../mobs';
import { DEFAULT_TUNING, type Tuning } from '../tuning';
import { MobBook, type Mob } from './mob-book';
import { AMMO_KEY as EXPORTED_KEY, createDefences, dropText, emptyText, type DefenceOwners, type Defences } from './defence-ai';

/** The storage key of the ammo record, written out: its name is frozen at release (spec B12), so a rename must fail a test. */
const KEY = 'ammo';
const STONE = BLOCK_BY_NAME['stone'].id;
/** Feet y on the flat ground of `loadFlat`: stone up to y 19. */
const G = 20;
const [ZOMBIE, , CRAWLER] = mobDefs(DEFAULT_TUNING);
/** A zombie that does not die in a test that counts shots. */
const TANK: MobDef = { ...ZOMBIE, hp: 100000 };

type Facing = 0 | 1 | 2 | 3;
const idOf = (name: string): number => BLOCK_BY_NAME[name].id;
const full = (name: string, facing: Facing = 0): number => variantId(idOf(name), facing, false);
const gray = (name: string, facing: Facing = 0): number => variantId(idOf(name), facing, true);

/** A copy of the default tuning with some defence rows changed. */
function tuned(over: { [K in keyof Tuning['defences']]?: Partial<Tuning['defences'][K]> }): Tuning {
	const defences = { ...DEFAULT_TUNING.defences };
	for (const k of Object.keys(over) as (keyof Tuning['defences'])[]) defences[k] = { ...defences[k], ...over[k] } as never;
	return { ...DEFAULT_TUNING, defences };
}

type Rig = {
	fake: FakeHost;
	api: ModApi;
	book: MobBook;
	d: Defences;
	/** Every `storage.set` the defences made, by key (a no-op set counts too). */
	sets: string[];
	/** How many times the defences asked for the tracked set. */
	trackedCalls: () => number;
	/** How many `block()` reads the defences made. */
	reads: () => number;
	step(n?: number): void;
	/** A mob on the ground at a cell (centre of the cell unless fractions are given). */
	mob(def: MobDef, x: number, z: number, y?: number): Mob;
	place(name: string, x: number, y: number, z: number, facing?: Facing): void;
	cell(x: number, y: number, z: number): number;
	shots(): number;
	toasts(): string[];
};

type RigOpts = { tuning?: Tuning; defs?: readonly DefenceDef[]; wraps?: boolean; mods?: ModsState; setup?: (fake: FakeHost) => void; chunks?: [number, number][]; multi?: boolean; owners?: DefenceOwners };

/** A fake host with the siege blocks, the pack on, and the defences wired in. Chunks 15..17 square are loaded (x and z 240..287). */
function rig(opts: RigOpts = {}): Rig {
	const tuning = opts.tuning ?? DEFAULT_TUNING;
	let api!: ModApi, book!: MobBook, d!: Defences;
	const sets: string[] = [];
	let trackedCalls = 0, reads = 0;
	const pack: PackDef = {
		...siege,
		rules: () => ({
			init(a) {
				api = a;
				book = new MobBook(a);
				const counting = {
					...a,
					storage: { ...a.storage, set: (k: string, v: unknown) => { sets.push(k); return a.storage.set(k, v); } },
					tracked: () => { trackedCalls++; return a.tracked(); },
					block: (x: number, y: number, z: number) => { reads++; return a.block(x, y, z); },
				};
				d = createDefences(counting, tuning, book, opts.defs, opts.owners);
				return {
					tick: () => d.tick(),
					onBlockEdit: (e: BlockEdit) => d.onBlockEdit(e),
					onLeave: () => d.onLeave(),
					dispose: () => d.dispose(),
				};
			},
		}),
	};
	const fake = createFakeHost({ packs: [pack], wraps: opts.wraps === true, ...(opts.multi === true ? { multi: true } : {}), ...(opts.mods === undefined ? {} : { mods: opts.mods }) });
	if (opts.wraps === true) { for (const cx of [31, 0, 1]) for (const cz of [15, 16, 17]) fake.loadFlat(cx, cz); }
	else for (let cx = 15; cx <= 17; cx++) for (let cz = 15; cz <= 17; cz++) if (!opts.chunks || opts.chunks.some(([a, b]) => a === cx && b === cz)) fake.loadFlat(cx, cz);
	// The player stands far from the action, so no solid block ever lands inside him.
	fake.player.x = opts.wraps === true ? 100.5 : 230.5; fake.player.z = opts.wraps === true ? 100.5 : 230.5;
	opts.setup?.(fake);
	fake.setPackEnabled('siege', true);
	const r: Rig = {
		fake, api, book, d, sets,
		trackedCalls: () => trackedCalls,
		reads: () => reads,
		step: (n = 1) => { for (let i = 0; i < n; i++) fake.step(0.1); },
		mob: (def, x, z, y = G) => book.add(def, x + 0.5, y, z + 0.5, 0, 1, 0)!,
		place: (name, x, y, z, facing = 0) => { fake.edit(x, y, z, full(name, facing), 'place'); },
		cell: (x, y, z) => fake.cell(x, y, z),
		shots: () => fake.rec.fx.filter((f) => f.op === 'shot').length,
		toasts: () => fake.out.toasts.map((t) => t.text),
	};
	return r;
}

const ahead = (facing: Facing, forward: number, side = 0): [number, number] => [[side, -forward], [forward, side], [-side, forward], [-forward, -side]][facing] as [number, number];

describe('hits and damage per tuning', () => {
	const dmg = DEFAULT_TUNING.defences;

	it('a Berry Turret shoots a zombie in the open and the damage lands after the flight', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();   // the place event is delivered
		const z = r.mob(TANK, 274, 270);
		const hp0 = z.hp;
		r.step();
		const shot = r.fake.rec.fx.find((f) => f.op === 'shot');
		expect(shot).toMatchObject({ op: 'shot', pack: 'siege', look: 'berry', speed: dmg.berry_turret.shotSpeed });
		expect(r.fake.rec.sounds.some((s) => s.name === 'shot')).toBe(true);
		expect(z.hp).toBe(hp0);   // still in the air
		r.step(10);
		expect(z.hp).toBeLessThan(hp0);
		expect((hp0 - z.hp) % dmg.berry_turret.damage).toBe(0);
		expect(r.fake.rec.mobs.filter((m) => m.op === 'hurt').length).toBeGreaterThan(0);
		expect(r.fake.rec.sounds.some((s) => s.name === 'mob_hit')).toBe(true);
	});

	it.each([
		['berry_turret', 4, 2],
		['big_berry_turret', 8, 4],
		['pebble_shooter', 6, 3],
		['arc_cannon', 10, 6],
	] as const)('%s takes %i blocks of distance and does %i damage per hit', (name, dist, damage) => {
		const r = rig();
		r.place(name, 270, G, 270, 1);   // facing east, for the shooter
		r.step();
		const z = r.mob(TANK, 270 + dist, 270);
		r.step(1);
		expect(r.shots()).toBe(1);
		r.step(25);
		// the first shot has landed; hits so far are whole multiples of the damage
		expect(TANK.hp - z.hp).toBeGreaterThanOrEqual(damage);
		expect((TANK.hp - z.hp) % damage).toBe(0);
	});

	it('the defence rows read the tuning (damage and ammo of the tuning file)', () => {
		const t = tuned({ berry_turret: { damage: 5, ammo: 7 } });
		const row = defenceDefs(t).find((d) => d.block === 'berry_turret')!;
		expect(row.ammo).toBe(7);
		expect(row.payload).toMatchObject({ damage: 5 });
		const r = rig({ tuning: t });
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = r.mob(TANK, 273, 270);
		r.step(8);
		expect(TANK.hp - z.hp).toBe(5);   // exactly one shot has landed by then (rate 50: the next is 1.2 s later)
	});

	it('a mob out of range is left alone, and a flying kind is ignored by ground-only rows', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 270 + 11, 270);   // range is 10
		r.step(5);
		expect(r.shots()).toBe(0);
		const flyer = r.mob({ ...TANK, move: 'flyer' }, 272, 270);
		r.step(5);
		expect(r.shots()).toBe(0);
		expect(flyer.hp).toBe(TANK.hp);
	});

	it('shoots the nearest of two mobs', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		const far = r.mob(TANK, 270, 276), near = r.mob(TANK, 273, 270);
		r.step(8);
		expect(near.hp).toBeLessThan(TANK.hp);
		expect(far.hp).toBe(TANK.hp);
	});
});

describe('the cone of the Pebble Shooter (yaw, +-vertical)', () => {
	const cone = DEFAULT_TUNING.defences.pebble_shooter.coneDeg;
	const spot = (facing: Facing, deg: number, dist = 6): [number, number] => {
		const rad = (deg * Math.PI) / 180;
		return ahead(facing, Math.cos(rad) * dist, Math.sin(rad) * dist);
	};
	const fires = (facing: Facing, deg: number, over: RigOpts = {}, y = G, dist = 6): boolean => {
		const r = rig(over);
		r.place('pebble_shooter', 270, G, 270, facing);
		r.step();
		const [dx, dz] = spot(facing, deg, dist);
		r.book.add(TANK, 270.5 + dx, y, 270.5 + dz, 0, 1, 0);
		r.step(3);
		return r.shots() > 0;
	};

	it.each([0, 1, 2, 3] as Facing[])('facing %i: straight ahead and just inside the cone fire, just outside does not', (f) => {
		expect(fires(f, 0)).toBe(true);
		expect(fires(f, cone - 2)).toBe(true);
		expect(fires(f, -(cone - 2))).toBe(true);
		expect(fires(f, cone + 2)).toBe(false);
		expect(fires(f, -(cone + 2))).toBe(false);
	});

	it.each([0, 1, 2, 3] as Facing[])('facing %i: a mob at either side is shot (a child puts it down any way), one right behind is not', (f) => {
		expect(fires(f, 90)).toBe(true);
		expect(fires(f, -90)).toBe(true);
		expect(fires(f, 180)).toBe(false);
		expect(fires(f, 160)).toBe(false);
		expect(fires(f, -160)).toBe(false);
	});

	it('the cone is wide: 150 degrees each side of the facing', () => {
		expect(cone).toBe(150);
	});

	it('the cone comes from the tuning: 10 degrees leaves a mob at 20 degrees alone, 35 shoots it', () => {
		expect(fires(0, 20, { tuning: tuned({ pebble_shooter: { coneDeg: 10 } }) })).toBe(false);
		expect(fires(0, 20, { tuning: tuned({ pebble_shooter: { coneDeg: 35 } }) })).toBe(true);
		expect(fires(0, 90, { tuning: tuned({ pebble_shooter: { coneDeg: 35 } }) })).toBe(false);
	});

	it('the shot is drawn toward the mob, even one at the side of the facing (damage rules are the same)', () => {
		const r = rig();
		r.place('pebble_shooter', 270, G, 270, 1);   // east
		r.step();
		const z = r.book.add(TANK, 272.5, G, 275.5, 0, 1, 0)!;   // 90 degrees to the south of the facing, 5 blocks out
		r.step(2);
		const s = r.fake.rec.fx.find((f) => f.op === 'shot')!;
		expect(s).toMatchObject({ op: 'shot', look: 'pebble' });
		if (s.op !== 'shot') throw new Error('not a shot');
		expect(s.from).toEqual({ x: 270.5, y: G + 0.5, z: 270.5 });
		expect(s.to.x).toBeCloseTo(272.5, 6);
		expect(s.to.z).toBeCloseTo(275.5, 6);   // the mob's place, not 0.5 ahead along the facing
		expect(s.to.y).toBeCloseTo(G + TANK.height * 0.5, 6);
		r.step(25);
		expect(z.hp).toBeLessThan(TANK.hp);   // and it hurts it like before
	});

	it('the Pebble Shooter sees through the treasure block and through its own pack blocks, but not through stone', () => {
		const TREASURE = BLOCK_BY_NAME['treasure_block'].id;
		const shotsWith = (blocker: number): number => {
			const r = rig();
			r.place('pebble_shooter', 270, G, 270, 1);
			r.step();
			r.mob(TANK, 276, 270);
			for (let y = G; y < G + 2; y++) r.fake.world.setBlock(273, y, 270, blocker);
			r.step(3);
			return r.shots();
		};
		expect(shotsWith(TREASURE)).toBe(1);
		expect(shotsWith(full('berry_turret'))).toBe(1);
		expect(shotsWith(gray('pop_mine'))).toBe(1);
		expect(shotsWith(STONE)).toBe(0);
	});


	it('vertical: a mob 2 blocks above the shooter is shot, 3 above (a ledge) is not', () => {
		const ledge = (up: number): boolean => fires(0, 0, { setup: (fake) => { fake.world.setBlock(270, G + up - 1, 264, STONE); } }, G + up, 6);
		expect(ledge(1)).toBe(true);
		expect(ledge(3)).toBe(false);
	});

	it('the shooter needs a line too: a wall between it and a mob inside the cone stops the shot', () => {
		const r = rig();
		r.place('pebble_shooter', 270, G, 270, 1);
		r.step();
		r.mob(TANK, 276, 270);
		r.fake.world.setBlock(273, G, 270, STONE);
		r.fake.world.setBlock(273, G + 1, 270, STONE);
		r.step(5);
		expect(r.shots()).toBe(0);
	});

	it('a mob in the same column as the shooter has no bearing and is not shot', () => {
		const r = rig();
		r.place('pebble_shooter', 270, G, 270, 0);
		r.step();
		r.book.add(TANK, 270.5, G + 1, 270.5, 0, 1, 0);
		r.step(3);
		expect(r.shots()).toBe(0);
	});
});

describe('line of sight', () => {
	it('the Berry Turret is a lobbed berry: a wall or a ridge between it and a mob does not stop it (needLine false)', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = r.mob(TANK, 277, 270);   // 7 blocks away, behind a wall 3 blocks high
		for (let y = G; y < G + 3; y++) for (let x = 272; x <= 273; x++) r.fake.world.setBlock(x, y, 270, STONE);
		r.step(2);
		expect(r.shots()).toBe(1);
		r.step(15);
		expect(z.hp).toBeLessThan(TANK.hp);
	});

	it('the Berry Turret reaches 10 blocks (a mob 9 away is shot, 11 away is not)', () => {
		const at = (d: number): boolean => {
			const r = rig();
			r.place('berry_turret', 270, G, 270);
			r.step();
			r.mob(TANK, 270 + d, 270);
			r.step(3);
			return r.shots() > 0;
		};
		expect(at(9)).toBe(true);
		expect(at(11)).toBe(false);
	});

	it('the Big Berry Turret, the Pebble Shooter and the Arc Cannon keep their rule: only the Arc Cannon ignores a wall', () => {
		const shotsBehindWall = (name: string): number => {
			const r = rig();
			r.place(name, 270, G, 270, 1);
			r.step();
			r.mob(TANK, 276, 270);
			for (let y = G; y < G + 3; y++) r.fake.world.setBlock(273, y, 270, STONE);
			r.step(3);
			return r.shots();
		};
		expect(shotsBehindWall('big_berry_turret')).toBe(0);
		expect(shotsBehindWall('pebble_shooter')).toBe(0);
		expect(shotsBehindWall('arc_cannon')).toBe(1);
	});

	it('a solid block between the turret and the mob stops the shot, and taking it away lets it through', () => {
		const r = rig();
		r.place('big_berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 275, 270);
		r.fake.world.setBlock(272, G, 270, STONE);
		r.fake.world.setBlock(272, G + 1, 270, STONE);
		r.step(5);
		expect(r.shots()).toBe(0);
		r.fake.world.setBlock(272, G, 270, 0);
		r.fake.world.setBlock(272, G + 1, 270, 0);
		r.step(2);
		expect(r.shots()).toBe(1);
	});

	it("the shooter's own cell does not block it (it is a solid block), and neither does a block in the target's cell", () => {
		const r = rig();
		r.place('big_berry_turret', 270, G, 270);
		r.step();
		const z = r.mob(TANK, 273, 270);
		r.step(2);
		expect(r.shots()).toBe(1);
		expect(r.cell(270, G, 270)).toBe(full('big_berry_turret'));
		// a mob whose feet cell is a solid block (stuck in the wall): the line to it still ends in its own cell
		r.book.remove(z.id, 'silent');
		const w = r.mob(TANK, 273, 273);
		r.fake.world.setBlock(273, G, 273, STONE);
		r.step(14);
		expect(r.shots()).toBeGreaterThan(1);
		expect(w.hp).toBeLessThan(TANK.hp);
	});

	it('the aim is the body centre: a wall one block high hides the feet but not the chest of a zombie', () => {
		const r = rig();
		r.place('big_berry_turret', 270, G + 1, 270);   // on a block, so the muzzle is at y 22.5
		r.fake.world.setBlock(270, G, 270, STONE);
		r.step();
		r.mob(TANK, 275, 270);
		// a low wall in front of the mob: y G only. The line from y 22.5 to the chest (y 21) passes over it.
		for (let x = 272; x <= 274; x++) r.fake.world.setBlock(x, G, 270, STONE);
		r.step(2);
		expect(r.shots()).toBe(1);
	});

	it('an unloaded cell on the line blocks the shot', () => {
		const t = tuned({ big_berry_turret: { range: 40 } });
		const open = rig({ tuning: t });
		open.place('big_berry_turret', 268, G, 270);
		open.step();
		open.mob(TANK, 285, 270);
		open.step(2);
		expect(open.shots()).toBe(1);
		// chunk x 16 (x 256..271) is the gap between the turret at x 255 and the mob at x 275
		const dark = rig({ tuning: t, chunks: [[15, 16], [17, 16]] });
		dark.place('big_berry_turret', 255, G, 270);
		dark.step();
		dark.mob(TANK, 275, 270);
		dark.step(3);
		expect(dark.shots()).toBe(0);
	});

	it('the Arc Cannon needs no line: a wall and a gap in the world do not stop it', () => {
		const r = rig({ chunks: [[15, 16], [17, 16]] });
		r.place('arc_cannon', 255, G, 270);
		r.step();
		r.mob(TANK, 265, 270);   // chunk 16 is not loaded: the mob stands in the dark, but the position is data
		for (let y = G; y < G + 6; y++) r.fake.world.setBlock(258, y, 270, STONE);
		r.step(2);
		expect(r.shots()).toBe(1);
	});
});

describe('cooldown', () => {
	it('fires once per 60 000 / rate ms: rate 50 is every 1.2 s, 12 ticks', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		const at: number[] = [];
		for (let i = 0; i < 40; i++) {
			const before = r.shots();
			r.step();
			if (r.shots() > before) at.push(i);
		}
		expect(at.length).toBeGreaterThanOrEqual(3);
		for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBe(12);
	});

	it('rate 0 means no cooldown: it fires on every tick', () => {
		const t = DEFAULT_TUNING;
		const defs = defenceDefs(t).map((d) => (d.block === 'berry_turret' ? { ...d, rate: 0 } : d));
		const r = rig({ defs });
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(10);
		expect(r.shots()).toBe(10);
	});
});

describe('hitscan with a travel delay', () => {
	it('the damage lands distance / speed seconds after the shot, not before', () => {
		const t = tuned({ arc_cannon: { range: 30, shotSpeed: 5 } });
		const r = rig({ tuning: t });
		r.place('arc_cannon', 260, G, 270);
		r.step();
		const z = r.mob(TANK, 280, 270);   // 20 blocks at speed 5: 4 s = 40 ticks (a bit more from the height)
		r.step();   // fires
		expect(r.shots()).toBe(1);
		r.step(35);
		expect(z.hp).toBe(TANK.hp);
		r.step(10);
		expect(z.hp).toBeLessThan(TANK.hp);
	});

	it('the damage still lands when the mob walks away, and a mob that died on the way takes nothing and gives nothing twice', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = r.mob({ ...ZOMBIE, hp: 2 }, 276, 270);
		r.step(1);   // fires one berry (damage 2)
		r.book.move(z, z.x + 1, z.y, z.z, 0);
		r.book.remove(z.id, 'silent');   // gone before it lands
		r.step(10);
		expect(r.fake.out.given).toEqual([]);
		expect(r.toasts()).toEqual([]);
	});
});

describe('splash', () => {
	it('hurts mobs within the radius of the aimed point, and none outside it', () => {
		const r = rig();
		r.place('arc_cannon', 266, G, 270);
		r.step();
		const target = r.mob(TANK, 276, 270), near = r.mob(TANK, 277, 271), edge = r.mob(TANK, 278, 270), far = r.mob(TANK, 276, 274);
		r.step(1);
		const shot = r.fake.rec.fx.find((f) => f.op === 'shot');
		expect(shot).toMatchObject({ op: 'shot', look: 'ball', arc: 4 });
		r.step(12);
		const dmg = DEFAULT_TUNING.defences.arc_cannon.damage;
		expect(TANK.hp - target.hp).toBe(dmg);
		expect(TANK.hp - near.hp).toBe(dmg);   // 1.41 from the point
		expect(TANK.hp - edge.hp).toBe(dmg);   // exactly 2 (the radius)
		expect(far.hp).toBe(TANK.hp);          // 4 away
	});

	it('uses the target position at fire time: a mob that moved into the radius afterwards is hit, one that was inside but left is not', () => {
		const r = rig();
		r.place('arc_cannon', 266, G, 270);
		r.step();
		const target = r.mob(TANK, 276, 270), inside = r.mob(TANK, 277, 270), outside = r.mob(TANK, 276, 274);
		r.step(1);
		r.book.move(target, target.x, target.y, target.z - 5, 0);   // the target walks off: the ball still lands where it was aimed
		r.book.move(inside, inside.x, inside.y, inside.z + 6, 0);
		r.book.move(outside, 276.5, G, 271.5, 0);
		r.step(12);
		expect(inside.hp).toBe(TANK.hp);
		expect(TANK.hp - outside.hp).toBe(DEFAULT_TUNING.defences.arc_cannon.damage);
		expect(target.hp).toBeLessThan(TANK.hp);
	});

	it('a target that died on the way: the ball still lands and hurts the rest', () => {
		const r = rig();
		r.place('arc_cannon', 266, G, 270);
		r.step();
		const target = r.mob(TANK, 276, 270), other = r.mob(TANK, 277, 270);
		r.step(1);
		r.book.remove(target.id, 'silent');
		r.step(12);
		expect(TANK.hp - other.hp).toBe(DEFAULT_TUNING.defences.arc_cannon.damage);
	});
});

describe('the Pop Mine', () => {
	const cellsAround = (r: Rig, x: number, y: number, z: number): number[] => {
		const out: number[] = [];
		for (let dx = -4; dx <= 4; dx++) for (let dy = -2; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++) out.push(r.cell(x + dx, y + dy, z + dz));
		return out;
	};
	const mineRig = (): Rig => {
		const r = rig();
		r.place('pop_mine', 270, G, 270);
		r.step();
		return r;
	};

	it('a ground mob on top of it sets it off: every ground mob within the radius takes the damage, and the blast has a radius', () => {
		const r = mineRig();
		const on = r.mob(TANK, 270, 270, G + 1);
		const near = r.mob(TANK, 272, 270);   // 2 blocks away, not touching: inside 2.5
		const far = r.mob(TANK, 275, 270);
		r.step();
		expect(r.fake.rec.fx.find((f) => f.op === 'blast')).toMatchObject({ op: 'blast', x: 270.5, y: G + 0.5, z: 270.5, radius: 2.5 });
		const dmg = DEFAULT_TUNING.defences.pop_mine.damage;
		expect(TANK.hp - on.hp).toBe(dmg);
		expect(TANK.hp - near.hp).toBe(dmg);
		expect(far.hp).toBe(TANK.hp);
	});

	it.each([[1, 0], [-1, 0], [0, 1], [0, -1]])('a mob on the same level next to it (%i, %i) sets it off', (dx, dz) => {
		const r = mineRig();
		r.mob(TANK, 270 + dx, 270 + dz);
		r.step();
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
	});

	it('it does not go off for a mob 2 cells away, a mob diagonal to it, a mob one level above beside it, or a flyer', () => {
		for (const [dx, dz, up] of [[2, 0, 0], [1, 1, 0], [1, 0, 1], [0, 2, 0], [1, 0, 2], [0, 1, -1], [2, 0, 1]]) {
			const r = mineRig();
			if (up < 0) r.fake.world.setBlock(270 + dx, G - 1, 270 + dz, 0);
			r.mob(TANK, 270 + dx, 270 + dz, G + up);
			r.step(3);
			expect(r.fake.rec.fx.filter((f) => f.op === 'blast'), `${dx},${dz},${up}`).toHaveLength(0);
		}
		const r = mineRig();
		r.mob({ ...TANK, move: 'flyer' }, 270, 270, G + 1);
		r.step(3);
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(0);
	});

	it('a mob whose feet read a hair under the top face still counts as on top (float error in the walk)', () => {
		const r = mineRig();
		r.book.add(TANK, 270.5, G + 1 - 1e-6, 270.5, 0, 1, 0);
		r.step();
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
	});

	it('a Pop Mine with 3 ammo still blows itself up on the first blast: gray at once, no ammo left over, no second blast', () => {
		const r = rig({ tuning: tuned({ pop_mine: { ammo: 3 } }) });
		r.place('pop_mine', 270, G, 270);
		r.step();
		r.mob(TANK, 271, 270);
		r.step(1);
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
		expect(r.cell(270, G, 270)).toBe(gray('pop_mine')); // all the ammo went with the blast (a self-destruct), not 3 -> 2
		r.step(20);
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
		expect(r.fake.mods.get()?.storage['siege']?.['ammo']).toMatchObject({ e: [] }); // and no entry is kept for it
	});

	it('the last shot turns the defence gray in the SAME tick (not one tick later)', () => {
		const r = rig({ tuning: tuned({ berry_turret: { ammo: 1 } }) });
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 274, 270);
		r.step(1);
		expect(r.shots()).toBe(1);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret'));
	});

	it('changes no block except its own, which becomes the gray variant; it blows once', () => {
		const r = mineRig();
		const before = cellsAround(r, 270, G, 270);
		r.mob(TANK, 271, 270);
		r.step(3);
		const after = cellsAround(r, 270, G, 270);
		const diff = after.map((v, i) => (v === before[i] ? -1 : i)).filter((i) => i >= 0);
		expect(diff).toHaveLength(1);
		expect(r.cell(270, G, 270)).toBe(gray('pop_mine'));
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
		r.step(10);
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
	});

	it('a mob killed by the blast drops its item', () => {
		const r = mineRig();
		r.mob(ZOMBIE, 271, 270);   // hp 10, the blast does 20
		r.step();
		expect(r.book.count()).toBe(0);
		expect(r.fake.out.given).toEqual([{ item: 'bone', count: 1, hotbar: false }]);
		expect(r.toasts()).toContain(dropText(1, 'Bone'));
	});
});

describe('death, drop and the merged toast', () => {
	it('a kill removes the mob with a puff, plays the pop, gives the drop to the owner and toasts "+1 Bone" with a merge key', () => {
		const r = rig();
		r.place('big_berry_turret', 270, G, 270);
		r.step();
		const z = r.mob({ ...ZOMBIE, hp: 4 }, 274, 270);
		r.step(10);
		expect(r.book.get(z.id)).toBeUndefined();
		expect(r.fake.rec.mobs.find((m) => m.op === 'remove')).toMatchObject({ id: z.id, how: 'puff' });
		expect(r.fake.rec.sounds.some((s) => s.name === 'mob_pop')).toBe(true);
		expect(r.fake.out.given).toEqual([{ item: 'bone', count: 1, hotbar: false }]);
		expect(r.fake.player.inventory.bone).toBe(1);
		// the host puts the pack name in front of the merge key
		expect(r.fake.out.toasts).toEqual([{ text: '+1 Bone', merge: 'siege:drop:bone' }]);
	});

	it('a mob killed earlier in the same tick (by a mine) is not shot by a defence later in the scan', () => {
		const r = rig();
		r.place('pop_mine', 270, G, 270);
		r.place('berry_turret', 270, G, 266);
		r.step();
		r.mob(ZOMBIE, 271, 270);   // next to the mine (it dies, hp 10 < 20) and 5 blocks from the turret, in the open
		r.step();
		expect(r.book.count()).toBe(0);
		expect(r.shots()).toBe(0);
	});

	it('the drop count of the kind is given and shown', () => {
		const r = rig();
		r.place('big_berry_turret', 270, G, 270);
		r.step();
		r.mob({ ...ZOMBIE, hp: 4, drop: { item: 'bone', label: 'Bone', count: 3 } }, 274, 270);
		r.step(10);
		expect(r.fake.out.given).toEqual([{ item: 'bone', count: 3, hotbar: false }]);
		expect(r.fake.out.toasts.map((t) => t.text)).toEqual(['+3 Bone']);
	});

	it('several kills use one merge key per item, so the host can make "+3 Bone"; a crawler drops string', () => {
		const r = rig();
		for (const z of [270, 274, 278]) r.place('berry_turret', 270, G, z);
		r.step();
		for (const z of [270, 274]) r.mob({ ...ZOMBIE, hp: 1 }, 274, z);
		r.mob({ ...CRAWLER, hp: 1 }, 274, 278);
		r.step(12);
		expect(r.book.count()).toBe(0);
		const merges = r.fake.out.toasts.map((t) => t.merge);
		expect(merges.filter((m) => m === 'siege:drop:bone')).toHaveLength(2);
		expect(merges.filter((m) => m === 'siege:drop:string')).toHaveLength(1);
		expect(r.fake.out.toasts.find((t) => t.merge === 'siege:drop:string')!.text).toBe('+1 String');
	});

	it('every toast the defences write passes the kid word rules (<= 12 words a sentence, no banned word)', () => {
		const texts = [...defenceDefs(DEFAULT_TUNING).map((d) => emptyText(d.label)), ...mobDefs(DEFAULT_TUNING).map((m) => dropText(m.drop.count, m.drop.label))];
		for (const t of texts) expect(lintKidString(t), t).toEqual([]);
		expect(emptyText('Berry Turret')).toBe('Berry Turret is empty. Dig it up and put it down again.');
	});
});

describe('ammo', () => {
	const t3 = tuned({ berry_turret: { ammo: 3 } });
	/** A turret with 3 shots, rate high enough that the test is short. */
	const fast = (over: RigOpts = {}): Rig => rig({ tuning: t3, defs: defenceDefs(t3).map((d) => (d.block === 'berry_turret' ? { ...d, rate: 600 } : d)), ...over });
	const saved = (r: Rig): unknown => r.fake.mods.get()?.storage['siege']?.[KEY];

	it('each shot takes one; at 0 the block turns gray with its facing kept, and it stops shooting', () => {
		for (const f of [0, 1, 2, 3] as Facing[]) {
			const r = fast();
			r.place('berry_turret', 270, G, 270, f);
			r.step();
			r.mob(TANK, 273, 270);
			r.step(30);
			expect(r.shots()).toBe(3);
			expect(r.cell(270, G, 270)).toBe(gray('berry_turret', f));
		}
	});

	it('the first empty defence of a world says how to fill it, once; a second one says nothing', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.place('berry_turret', 270, G, 272);
		r.step();
		r.mob(TANK, 273, 271);
		r.step(40);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret'));
		expect(r.cell(270, G, 272)).toBe(gray('berry_turret'));
		expect(r.toasts().filter((x) => x === 'Berry Turret is empty. Dig it up and put it down again.')).toHaveLength(1);
	});

	it('the told flag is kept in the record, so a later session does not tell again', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(30);
		expect(saved(r)).toEqual({ v: 1, e: [], told: true });
		const again = fast({
			mods: structuredClone(r.fake.mods.get()!),
			setup: (fake) => { fake.edit(270, G, 270, gray('berry_turret'), 'place'); fake.edit(270, G, 272, full('berry_turret'), 'place'); },
		});
		again.mob(TANK, 273, 272);
		again.step(30);
		expect(again.cell(270, G, 272)).toBe(gray('berry_turret'));
		expect(again.toasts().filter((x) => x.includes('is empty'))).toHaveLength(0);
	});

	it('digging up the gray one and putting it down again gives a full one', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270, 2);
		r.step();
		const z = r.mob(TANK, 273, 270);
		r.step(30);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret', 2));
		r.fake.edit(270, G, 270, 0, 'mine');
		r.step();
		r.place('berry_turret', 270, G, 270, 2);
		r.step();
		const hp = z.hp;
		r.step(30);
		expect(r.shots()).toBe(6);
		expect(z.hp).toBeLessThan(hp);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret', 2));
	});

	it('putting a gray one over itself with the replace action refills it too', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(30);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret'));
		r.fake.edit(270, G, 270, full('berry_turret'), 'replace');
		r.step(30);
		expect(r.shots()).toBe(6);
	});

	it('refill() (a won wave): a gray defence is loaded again with its facing, a half-used one is full, the record is clear, no toast', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270, 2);
		r.place('berry_turret', 270, G, 274, 1);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(30);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret', 2));
		expect(r.cell(270, G, 274)).toBe(gray('berry_turret', 1));
		const toasts = r.toasts().length;
		r.d.refill();
		expect(r.cell(270, G, 270)).toBe(full('berry_turret', 2));
		expect(r.cell(270, G, 274)).toBe(full('berry_turret', 1));
		expect(saved(r)).toEqual({ v: 1, e: [], told: true });   // the told flag stays; no entry is left
		expect(r.toasts().length).toBe(toasts);
		// and they shoot a full load again: 3 shots each, then gray again
		const before = r.shots();
		r.step(60);
		expect(r.shots() - before).toBeGreaterThanOrEqual(3);
	});

	it('refill() brings a half-used defence back to full: its entry is gone and it has all its shots again', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = r.mob(TANK, 273, 270);
		r.step(1);
		expect(r.shots()).toBeGreaterThan(0);
		expect(r.shots()).toBeLessThan(3);
		r.d.flush();
		expect(saved(r)).toMatchObject({ v: 1, e: [[270, G, 270, expect.any(Number)]] });
		r.d.refill();
		expect(saved(r)).toBeUndefined();
		r.book.remove(z.id, 'silent');
		r.mob(TANK, 273, 270);
		const before = r.shots();
		r.step(40);
		expect(r.shots() - before).toBe(3);   // a full load, not what was left
	});

	it('refill() also re-arms a spent Pop Mine', () => {
		const r = rig();
		r.place('pop_mine', 270, G, 270);
		r.step();
		r.mob(TANK, 271, 270);
		r.step(3);
		expect(r.cell(270, G, 270)).toBe(gray('pop_mine'));
		r.d.refill();
		expect(r.cell(270, G, 270)).toBe(full('pop_mine'));
	});

	it('refill() on an idle game with nothing placed writes nothing', () => {
		const r = rig();
		r.step();
		const before = r.sets.length;
		r.d.refill();
		expect(r.sets.length).toBe(before);
	});

	it('putting a new block over a partly used one with the replace action refills it', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(1);   // one shot, 2 left
		r.fake.edit(270, G, 270, full('berry_turret', 2), 'replace');
		r.step(40);
		expect(r.shots()).toBe(4);   // 1 + a full 3
	});

	it('a turn (rotate) does not refill', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270, 0);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(2);   // one shot (the next is 0.1 s later at rate 600: fire, then wait)
		const shots = r.shots();
		expect(shots).toBeGreaterThanOrEqual(1);
		r.fake.edit(270, G, 270, full('berry_turret', 1), 'rotate');
		r.step(30);
		expect(r.shots()).toBe(3);   // 3 in all, not 3 + 3
	});

	it('a removal forgets the ammo of its cell, and a block put there later starts full', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(2);
		r.fake.edit(270, G, 270, 0, 'mine');
		r.step();
		r.place('berry_turret', 270, G, 270);
		r.step(30);
		expect(r.shots()).toBeGreaterThanOrEqual(4);   // the partial one fired at least once, the new one fires its 3
	});

	it('mining a partly used defence takes its entry out of the next write', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.place('berry_turret', 270, G, 272);
		r.step();
		r.mob(TANK, 273, 271);
		r.step(1);   // both fire once
		r.fake.edit(270, G, 270, 0, 'mine');
		r.step();
		r.d.flush();
		expect((saved(r) as { e: number[][] }).e.map((e) => e.slice(0, 3))).toEqual([[270, G, 272]]);   // the dug-up one is not in it
	});

	it('onLeave alone writes the partial ammo, once', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(1);
		r.d.onLeave();
		expect(r.sets).toEqual([KEY]);
		expect(saved(r)).toEqual({ v: 1, e: [[270, G, 270, 2]] });
		r.d.onLeave();
		expect(r.sets).toEqual([KEY]);
	});

	it('writes the record only at the listed moments: not per shot, not idle, once on empty, once on leave', () => {
		// ammo 100 (the default): shots do not write
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(60);
		expect(r.shots()).toBeGreaterThan(3);
		expect(r.sets).toEqual([]);
		// an idle game writes nothing, however long
		const idle = rig();
		idle.place('berry_turret', 270, G, 270);
		idle.step(600);
		expect(idle.sets).toEqual([]);
		// a wave ends: one write; again with nothing new: none
		r.d.flush();
		expect(r.sets).toEqual([KEY]);
		r.d.flush();
		r.d.onLeave();
		expect(r.sets).toEqual([KEY]);
		const rec = saved(r) as { e: number[][] };
		expect(rec.e).toHaveLength(1);
		expect(rec.e[0].slice(0, 3)).toEqual([270, G, 270]);
		expect(rec.e[0][3]).toBeLessThan(100);
		// more shots, then the pack goes off: written by onLeave / dispose
		r.step(30);
		r.fake.setPackEnabled('siege', false);
		expect(r.sets).toEqual([KEY, KEY]);
	});

	it('running empty writes at once; a refill writes at once; mining a partial one writes nothing until the next flush', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.place('berry_turret', 270, G, 272);
		r.step();
		r.mob(TANK, 273, 271);
		r.step(2);
		expect(r.sets).toEqual([]);   // partial: not written yet
		r.step(40);
		expect(r.sets.length).toBeGreaterThanOrEqual(1);
		const afterEmpty = r.sets.length;
		// both empty now. Dig one up (the gray one had no entry) and put it down: no entry was lost, nothing to write
		r.fake.edit(270, G, 270, 0, 'mine');
		r.step();
		r.place('berry_turret', 270, G, 270);
		r.step(2);
		expect(r.sets.length).toBe(afterEmpty);
		// a partial one: fire once, mine it (no write), put it down (the saved entry is stale: write)
		const b = fast();
		b.place('berry_turret', 270, G, 270);
		b.step();
		b.mob(TANK, 273, 270);
		b.step(2);
		b.d.flush();   // the wave ends mid-ammo: the entry is saved
		const n = b.sets.length;
		b.fake.edit(270, G, 270, 0, 'mine');
		b.step();
		expect(b.sets.length).toBe(n);
		b.place('berry_turret', 270, G, 270);
		b.step();
		expect(b.sets.length).toBe(n + 1);
		expect(saved(b)).toBeUndefined();   // nothing left to save: the key is removed
	});

	it('a partial defence keeps its ammo through a reload; the record is { v: 1, e: [[x, y, z, left]] }', () => {
		const first = rig({ tuning: t3, defs: defenceDefs(t3).map((d) => (d.block === 'berry_turret' ? { ...d, rate: 600 } : d)) });
		first.place('berry_turret', 270, G, 270);
		first.step();
		first.mob(TANK, 273, 270);
		first.step(1);   // one shot
		first.d.dispose();
		expect(saved(first)).toEqual({ v: 1, e: [[270, G, 270, 2]] });
		const again = rig({
			tuning: t3, defs: defenceDefs(t3).map((d) => (d.block === 'berry_turret' ? { ...d, rate: 600 } : d)),
			mods: structuredClone(first.fake.mods.get()!),
			setup: (fake) => { fake.edit(270, G, 270, full('berry_turret'), 'place'); },
		});
		again.mob(TANK, 273, 270);
		again.step(30);
		expect(again.shots()).toBe(2);   // 2 of 3 were left
		expect(again.cell(270, G, 270)).toBe(gray('berry_turret'));
	});

	it('orphan entries (no block there, a different block, a gray block, a bad shape, too much ammo) are dropped when the pack goes on', () => {
		const rec = { v: 1, e: [[270, G, 270, 2], [280, G, 280, 2], [270, G, 272, 2], [270, G, 274, 1], [1, 2, 3], 'x', [270, G, 276, 3], [270, G, 278, 0]] };
		const r = rig({
			tuning: t3,
			mods: { enabled: [], storage: { siege: { [KEY]: rec } } },
			setup: (fake) => {
				fake.edit(270, G, 270, full('berry_turret'), 'place');      // kept (2 of 3)
				fake.edit(270, G, 272, STONE, 'place');                      // not a defence
				fake.edit(270, G, 274, gray('berry_turret'), 'place');       // already gray
				fake.edit(270, G, 276, full('berry_turret'), 'place');       // 3 of 3 is full: not an entry
				fake.edit(270, G, 278, full('berry_turret'), 'place');       // 0 left is not an entry either
			},
		});
		expect(r.sets).toEqual([]);   // loading writes nothing
		r.d.flush();                   // the next flush writes the clean table
		expect(saved(r)).toEqual({ v: 1, e: [[270, G, 270, 2]] });
	});

	it('a saved entry with no block under it is dropped, and the next write cleans the record', () => {
		const r = rig({ tuning: t3, mods: { enabled: [], storage: { siege: { [KEY]: { v: 1, e: [[280, G, 280, 2]] } } } } });
		r.d.flush();
		expect(saved(r)).toBeUndefined();
	});

	it('a saved entry of 0 left does not turn a full block gray, and one bigger than a full defence is cut to a full one', () => {
		const r = rig({
			tuning: t3, defs: defenceDefs(t3).map((d) => (d.block === 'berry_turret' ? { ...d, rate: 600 } : d)),
			mods: { enabled: [], storage: { siege: { [KEY]: { v: 1, e: [[270, G, 270, 0], [270, G, 272, 9]] } } } },
			setup: (fake) => { fake.edit(270, G, 270, full('berry_turret'), 'place'); fake.edit(270, G, 272, full('berry_turret'), 'place'); },
		});
		r.mob(TANK, 273, 271);
		r.step(1);
		expect(r.cell(270, G, 270)).toBe(full('berry_turret'));
		expect(r.shots()).toBe(2);   // both fire at once
		r.step(40);
		expect(r.shots()).toBe(6);   // 3 each, not 3 + 9
	});

	it('a bad record (wrong version, not an object) reads as nothing', () => {
		for (const bad of [{ v: 2, e: [[270, G, 270, 1]] }, 'text', 7, null, { v: 1, e: 'no' }]) {
			const r = rig({ tuning: t3, mods: { enabled: [], storage: { siege: { [KEY]: bad } } }, setup: (fake) => { fake.edit(270, G, 270, full('berry_turret'), 'place'); } });
			r.mob(TANK, 273, 270);
			r.step(30);
			expect(r.shots(), JSON.stringify(bad)).toBe(3);
		}
	});

	it('garbage entries aimed at a REAL defence (fractions, strings, NaN, wrong length, nested, a prototype key) never throw, never half-load, and the defence stays full', () => {
		// Each entry points at the Berry Turret that stands at (270, G, 270): without the shape check the entry would be believed.
		const garbage: unknown[] = [
			[270, G, 270, 1.5], [270.5, G, 270, 1], [270, G, 270, '1'], ['270', G, 270, 1], [270, G, 270, NaN], [270, G, 270, Infinity],
			[270, G, 270, 1, 9], [270, G, 270], [[270], G, 270, 1], { 0: 270, 1: G, 2: 270, 3: 1, length: 4 }, null, undefined, 5, true,
		];
		for (const bad of garbage) {
			const r = rig({
				tuning: t3,
				mods: { enabled: [], storage: { siege: { [KEY]: { v: 1, e: [bad], told: 'yes', __proto__: { polluted: true } } } } },
				setup: (fake) => { fake.edit(270, G, 270, full('berry_turret'), 'place'); },
			});
			r.mob(TANK, 273, 270);
			expect(() => r.step(30), JSON.stringify(bad)).not.toThrow();
			expect(r.shots(), JSON.stringify(bad)).toBe(3);   // a full load: the garbage was not believed
			r.d.flush();
			expect(saved(r), JSON.stringify(bad)).toEqual({ v: 1, e: [], told: true });   // the turret ran dry (told once); nothing half-loaded is written back
			expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
		}
		// the whole list as one record, and `e` as every wrong type
		for (const e of [garbage, 'abc', 7, { length: 1 }, null, [garbage]]) {
			const r = rig({ tuning: t3, mods: { enabled: [], storage: { siege: { [KEY]: { v: 1, e } } } }, setup: (fake) => { fake.edit(270, G, 270, full('berry_turret'), 'place'); } });
			r.mob(TANK, 273, 270);
			expect(() => r.step(30)).not.toThrow();
			expect(r.shots()).toBe(3);
		}
	});

	it('a bad record writes nothing at load either', () => {
		const r = rig({ mods: { enabled: [], storage: { siege: { [KEY]: { v: 9 } } } } });
		r.step(50);
		expect(r.sets).toEqual([]);
	});

	it('the pack going off writes the partial ammo through the host (onLeave, then dispose)', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(1);
		const saves = r.fake.out.saves;
		r.fake.setPackEnabled('siege', false);
		expect(r.fake.out.saves).toBeGreaterThan(saves);
		expect(saved(r)).toEqual({ v: 1, e: [[270, G, 270, 2]] });
	});

	it('a defence that cannot be turned gray (the world refuses) is tried again, then toasts once', () => {
		const r = fast();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.fake.world.editGuard = (x, y, z) => !(x === 270 && y === G && z === 270);
		r.step(30);
		expect(r.cell(270, G, 270)).toBe(full('berry_turret'));
		expect(r.shots()).toBe(3);   // out of ammo: no fourth shot
		expect(r.toasts().filter((x) => x.includes('is empty'))).toHaveLength(0);
		r.fake.world.editGuard = null;
		r.step(2);
		expect(r.cell(270, G, 270)).toBe(gray('berry_turret'));
		expect(r.toasts().filter((x) => x.includes('is empty'))).toHaveLength(1);
	});

	it('the Pop Mine has one charge: blown, it is gray and a toast tells how to fill it', () => {
		const r = rig();
		r.place('pop_mine', 270, G, 270);
		r.step();
		r.mob(TANK, 271, 270);
		r.step(2);
		expect(r.cell(270, G, 270)).toBe(gray('pop_mine'));
		expect(r.toasts()).toContain('Pop Mine is empty. Dig it up and put it down again.');
		expect(r.fake.world.getBlock(270, G, 270)).toBe(idOf('pop_mine') + 1);
	});
});

describe('idle cost and lifecycle', () => {
	it('the ammo record key is `ammo`', () => {
		expect(EXPORTED_KEY).toBe('ammo');
	});

	it('with no live mob the defences do not even look at the tracked set', () => {
		const r = rig();
		for (let i = 0; i < 20; i++) r.place('berry_turret', 260 + i, G, 270);
		r.step(100);
		expect(r.trackedCalls()).toBe(0);
		r.mob(TANK, 275, 272);
		r.step(1);
		expect(r.trackedCalls()).toBe(1);
	});

	it('after dispose the shots in the air are gone, nothing more is shot and no more is written', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = r.mob(TANK, 276, 270);
		r.step(1);
		r.d.dispose();
		const sets = r.sets.length;
		r.step(40);   // the host keeps ticking and delivering events
		r.d.dispose();
		r.d.flush();
		expect(r.sets.length).toBe(sets);
		expect(r.shots()).toBe(1);
		expect(z.hp).toBe(TANK.hp);
	});

	it('a defence placed after the pack started shoots (the tracked set follows the world)', () => {
		const r = rig();
		r.step(3);
		r.mob(TANK, 273, 270);
		r.step(3);
		expect(r.shots()).toBe(0);
		r.place('berry_turret', 270, G, 270);
		r.step(3);
		expect(r.shots()).toBeGreaterThan(0);
	});

	it('a defence mined during the wave stops, and a mined one is not read as an orphan of another cell', () => {
		const r = rig();
		r.place('berry_turret', 270, G, 270);
		r.step();
		r.mob(TANK, 273, 270);
		r.step(2);
		const n = r.shots();
		r.fake.edit(270, G, 270, 0, 'mine');
		r.step(30);
		expect(r.shots()).toBe(n);
	});
});

describe('the planet seam', () => {
	it('a turret at x 2 shoots a zombie at x 510 (4 blocks away the short way), and a mine at x 511 feels a mob at x 0', () => {
		const r = rig({ wraps: true });
		r.place('berry_turret', 2, G, 260);
		r.step();
		const z = r.book.add(TANK, 510.5, G, 260.5, 0, 1, 0)!;
		r.step(10);
		expect(r.shots()).toBeGreaterThan(0);
		const s = r.fake.rec.fx.find((f) => f.op === 'shot')!;
		if (s.op !== 'shot') throw new Error('not a shot');
		expect(s.from.x).toBeCloseTo(2.5, 6);
		expect(s.to.x).toBeCloseTo(510.5, 6);
		expect(z.hp).toBeLessThan(TANK.hp);

		const m = rig({ wraps: true });
		m.place('pop_mine', 511, G, 262);
		m.step();
		m.book.add(TANK, 0.5, G, 262.5, 0, 1, 0);
		m.step(2);
		expect(m.fake.rec.fx.filter((f) => f.op === 'blast')).toHaveLength(1);
	});

	it('the cone and the splash work across the seam too', () => {
		const r = rig({ wraps: true });
		r.place('pebble_shooter', 2, G, 260, 3);   // west, toward x 511, 510 ...
		r.step();
		r.book.add(TANK, 509.5, G, 260.5, 0, 1, 0);
		r.step(3);
		expect(r.shots()).toBe(1);
		const c = rig({ wraps: true });
		c.place('arc_cannon', 5, G, 260);
		c.step();
		const a = c.book.add(TANK, 510.5, G, 260.5, 0, 1, 0)!, b = c.book.add(TANK, 0.5, G, 260.5, 0, 1, 0)!;
		c.step(14);
		expect(a.hp).toBeLessThan(TANK.hp);
		expect(b.hp).toBeLessThan(TANK.hp);
	});
});

describe('the cost of a tick', () => {
	/**
	 * 60 Big Berry Turrets on a lattice 3 apart (so they do not hide each other), range 24, and 20 mobs 18 to 21 blocks away.
	 * With the wall every line is read to its end and is blocked there: the most work a tick can do (1200 pairs, ~40 reads each).
	 */
	function crowded(wall: boolean): Rig {
		const t = tuned({ big_berry_turret: { range: 24, ammo: 0 } });
		const r = rig({ tuning: t, chunks: [14, 15, 16, 17].flatMap((cx) => [15, 16, 17].map((cz): [number, number] => [cx, cz])) });
		for (let ix = 0; ix < 6; ix++) for (let iz = 0; iz < 10; iz++) r.place('big_berry_turret', 238 + ix * 3, G, 250 + iz * 3);
		if (wall) for (let z = 240; z <= 290; z++) for (let y = G; y < G + 4; y++) r.fake.world.setBlock(256, y, z, STONE);
		r.step();
		for (let i = 0; i < 20; i++) r.mob({ ...TANK }, 258 + (i % 2), 250 + Math.floor((i * 27) / 20));
		return r;
	}

	it('60 defences x 20 mobs, every line blocked late: the scan stays fast (the measured numbers are printed)', () => {
		// Wall-clock time: the best mean of three runs (a stall of a busy machine moves one run, a slow scan moves all three).
		let best = Infinity;
		for (let attempt = 0; attempt < 3 && !(best < 4); attempt++) {
			const r = crowded(true);
			const times: number[] = [];
			const reads0 = r.reads();
			for (let i = 0; i < 120; i++) {
				const t0 = performance.now();
				r.d.tick();
				times.push(performance.now() - t0);
			}
			const run = times.slice(20).sort((a, b) => a - b);
			const mean = run.reduce((a, b) => a + b, 0) / run.length;
			console.log(`defences worst scan: 60 x 20, mean ${mean.toFixed(3)} ms, p95 ${run[Math.floor(run.length * 0.95)].toFixed(3)} ms, max ${run[run.length - 1].toFixed(3)} ms (run ${attempt + 1})`);
			const perTick = (r.reads() - reads0) / 120;
			console.log(`  reads per tick: ${perTick.toFixed(0)}`);
			expect(r.shots()).toBe(0);   // the wall really blocks everything: the work was the line tests
			expect(perTick).toBeGreaterThan(5000);   // and there was a lot of it (a test that cannot fail would pass an empty scan)
			best = Math.min(best, mean);
		}
		expect(best).toBeLessThan(4);
	});

	it('60 defences x 20 mobs, all firing: the host step (events, tracked, rules) stays fast', () => {
		const r = crowded(false);
		const times: number[] = [];
		for (let i = 0; i < 100; i++) {
			const t0 = performance.now();
			r.step();
			times.push(performance.now() - t0);
		}
		const run = times.slice(10).sort((a, b) => a - b);
		const mean = run.reduce((a, b) => a + b, 0) / run.length;
		console.log(`defences firing: 60 x 20, step mean ${mean.toFixed(3)} ms, p95 ${run[Math.floor(run.length * 0.95)].toFixed(3)} ms, max ${run[run.length - 1].toFixed(3)} ms, shots ${r.shots()}`);
		expect(r.shots()).toBeGreaterThan(60);
		expect(mean).toBeLessThan(4);
	});
});

describe('owners (spec C section 9)', () => {
	/** A multiplayer fake with two players (ids 1 and 2, keys 'a' and 'b'). */
	const two = (o: RigOpts = {}): Rig => rig({ multi: true, ...o, setup: (fake) => { fake.addPlayer({ name: 'A' }); fake.addPlayer({ name: 'B' }); o.setup?.(fake); } });
	const mobOf = (r: Rig, owner: number, def: MobDef, x: number, z: number): Mob => r.book.add(def, x + 0.5, G, z + 0.5, 0, 1, 0, owner)!;

	it('a drop, its toast and the give go to the owner of the MOB, whoever\'s defence killed it', () => {
		const r = two();
		r.place('berry_turret', 270, G, 270);
		r.step();
		mobOf(r, 2, { ...ZOMBIE, hp: 1 }, 274, 270);
		r.step(12);
		expect(r.book.count()).toBe(0);
		expect(r.fake.givenTo(2)).toEqual([{ item: 'bone', count: 1, hotbar: false }]);
		expect(r.fake.toastsOf(2)).toEqual([{ text: '+1 Bone', merge: 'siege:drop:bone' }]);
		expect(r.fake.givenTo(1)).toEqual([]);
		expect(r.fake.toastsOf(1)).toEqual([]);
		expect(r.fake.givenTo(0)).toEqual([]);
	});

	it('the fight sounds go to every roster player: the mob\'s owner at full gain, the others at half', () => {
		const r = two();
		r.place('berry_turret', 270, G, 270);
		r.step();
		mobOf(r, 1, { ...ZOMBIE, hp: 3 }, 274, 270);
		r.step(25);
		for (const name of ['shot', 'mob_hit', 'mob_pop']) {
			const calls = r.fake.rec.sounds.filter((x) => x.name === name);
			expect(calls.length, name).toBeGreaterThan(0);
			expect(calls.filter((x) => x.to === 1).every((x) => x.gain === 1), name).toBe(true);
			expect(calls.filter((x) => x.to === 2).every((x) => x.gain === 0.5), name).toBe(true);
			expect(calls.filter((x) => x.to === 1)).toHaveLength(calls.length / 2);   // one call per player
		}
	});

	it('a frozen mob is not a target, and a shot in the air waits for its wave to resume', () => {
		let frozen = true;
		const r = two({ owners: { ownerAt: () => null, frozen: (m) => frozen && m.owner === 2 } });
		r.place('berry_turret', 270, G, 270);
		r.step();
		const z = mobOf(r, 2, TANK, 278, 270);
		r.step(20);
		expect(r.shots()).toBe(0);   // the wave of owner 2 is held: nothing shoots at its mobs
		frozen = false;
		r.step(1);
		expect(r.shots()).toBe(1);   // the wave resumes and the turret fires
		frozen = true;               // the wave is held again with the shot in the air (8 blocks: it needs about half a second)
		const hp = z.hp;
		r.step(30);
		expect(z.hp).toBe(hp);       // the shot waits for the wave
		frozen = false;
		r.step(30);
		expect(z.hp).toBeLessThan(hp);
	});

	it('a mine does not blow up on a frozen mob', () => {
		const r = two({ owners: { ownerAt: () => null, frozen: () => true } });
		r.place('pop_mine', 270, G, 270);
		r.step();
		mobOf(r, 1, TANK, 270, 270);
		r.step(10);
		expect(r.fake.rec.fx.filter((f) => f.op === 'blast')).toEqual([]);
	});

	it('a win fills only the defences within `near.distance` of the winner\'s treasure', () => {
		const r = rig();
		for (const [x, z] of [[262, 262], [284, 284]]) r.fake.edit(x, G, z, gray('berry_turret'), 'place');
		r.step();
		r.d.refill({ x: 264, z: 264, distance: 10 });
		expect(r.cell(262, G, 262)).toBe(full('berry_turret'));   // near: loaded again
		expect(r.cell(284, G, 284)).toBe(gray('berry_turret'));   // far: it keeps its state
		r.d.refill();
		expect(r.cell(284, G, 284)).toBe(full('berry_turret'));   // no `near` (solo): every defence
	});

	it('a far defence keeps its ammo entry when a near win refills', () => {
		const r = rig({ mods: { enabled: ['siege'], storage: { siege: { ammo: { v: 1, e: [[262, G, 262, 4], [284, G, 284, 9]] } } } }, setup: (fake) => { fake.edit(262, G, 262, full('berry_turret'), 'place'); fake.edit(284, G, 284, full('berry_turret'), 'place'); } });
		r.step();
		r.d.refill({ x: 264, z: 264, distance: 10 });
		expect(r.fake.mods.get()?.storage['siege']?.[KEY]).toEqual({ v: 1, e: [[284, G, 284, 9]] });
	});

	it('the "empty" toast and its `told` flag are per owner of the kingdom; a defence outside every kingdom tells nobody', () => {
		const t = tuned({ berry_turret: { ammo: 1, range: 30, rate: 600 } });
		// x below 265: owner 1 (key a); 265 to 274: owner 2 (key b); beyond: nobody.
		const r = two({ tuning: t, owners: { ownerAt: (x) => (x < 265 ? 1 : x < 275 ? 2 : null), frozen: () => false } });
		for (const [x, z] of [[260, 270], [261, 272], [270, 270], [271, 272], [280, 270]]) r.place('berry_turret', x, G, z);
		r.step();
		mobOf(r, 1, TANK, 268, 271);
		r.step(40);
		for (const [x, z] of [[260, 270], [261, 272], [270, 270], [271, 272], [280, 270]]) expect(r.cell(x, G, z), `${x},${z}`).toBe(gray('berry_turret'));
		const empties = (id: number) => r.fake.toastsOf(id).filter((x) => x.text === 'Berry Turret is empty. Dig it up and put it down again.');
		expect(empties(1)).toHaveLength(1);   // two empty defences of owner 1, one toast
		expect(empties(2)).toHaveLength(1);
		expect(r.fake.toastsOf(0)).toEqual([]);
		// Each owner's flag lives in his own scope; the ammo record (world) has none of it.
		const scopes = r.fake.mods.get()?.scopes?.['siege'];
		expect(scopes?.['a']?.['told']).toBe(true);
		expect(scopes?.['b']?.['told']).toBe(true);
		expect((r.fake.mods.get()?.storage['siege']?.[KEY] as { told?: boolean } | undefined)?.told).toBeUndefined();
	});

	it('an owner told in an earlier session is not told again', () => {
		const t = tuned({ berry_turret: { ammo: 1, range: 30, rate: 600 } });
		const r = two({
			tuning: t, owners: { ownerAt: () => 1, frozen: () => false },
			mods: { enabled: ['siege'], storage: {}, scopes: { siege: { a: { told: true } } } },
		});
		r.place('berry_turret', 260, G, 270);
		r.step();
		mobOf(r, 1, TANK, 264, 271);
		r.step(20);
		expect(r.cell(260, G, 270)).toBe(gray('berry_turret'));
		expect(r.fake.toastsOf(1)).toEqual([]);
	});

	it('solo (no owners given): the owner of everything is player 0 and the told flag stays in the ammo record', () => {
		const r = rig({ tuning: tuned({ berry_turret: { ammo: 1, range: 30, rate: 600 } }) });
		r.place('berry_turret', 260, G, 270);
		r.step();
		r.mob(TANK, 264, 271);
		r.step(20);
		expect(r.toasts().filter((x) => x.includes('is empty'))).toHaveLength(1);
		expect(r.fake.mods.get()?.storage['siege']?.[KEY]).toEqual({ v: 1, e: [], told: true });
		expect(r.fake.mods.get()?.scopes).toBeUndefined();   // a solo save never grows a scope
	});
});
