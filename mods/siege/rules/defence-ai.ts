/**
 * The defences of the Treasure Siege (spec B 8): what the five placed blocks do each tick. Pure rules over the Mod API: the
 * tracked defences (`api.tracked()`) look at the live mobs of the `MobBook`, shoot with a travel delay, blow up, take their
 * ammo, turn gray when empty and give the drop of a beaten mob to the player.
 *
 *   const defences = createDefences(api, tuning, book);   // the optional 4th argument is a list of rows, for tests
 *   // in the ModInstance:  tick: () => defences.tick(),  onBlockEdit: (e) => defences.onBlockEdit(e),
 *   //                      onLeave: () => defences.onLeave(),  dispose: () => defences.dispose()
 *   // when a wave ends:    defences.flush()
 *
 * Rules, in the order of a tick:
 *  1. Shots whose flight is over land (`distance / speed` seconds of mod time). The target takes the damage if it is alive;
 *     a splash shot also hurts every OTHER mob within `splash` of the point it was aimed at (the target's body centre when it
 *     fired), where those mobs are now. A dead target does not stop the splash: the ball still lands.
 *  2. With no live mob nothing else is done (an idle base costs nothing).
 *  3. Each tracked defence that is full enough (not gray), off cooldown and in a loaded cell looks for a target:
 *     - `distance`: a live mob of a kind in `targets` within `range` of the defence centre; `needLine: false` (the Arc
 *       Cannon) tests the distance only;
 *     - `sight` (the Pebble Shooter): the same, and the mob's bearing is within `coneDeg` of the way the block faces
 *       (the variant's facing 0..3 = N, E, S, W; the cone is the half angle), and its body centre is within `vertical`
 *       blocks above or below the defence centre;
 *     - `touch` (the Pop Mine): a ground mob whose feet cell is on top of the mine or orthogonally next to it (same level);
 *     - the line of sight steps `block()` along the segment (`LineOfSight`), skipping the defence's cell and the target's cell;
 *       the Treasure Block and the pack's own defence blocks are see-through, walls and ground block;
 *     - the nearest valid mob is the target. Aim is the BODY CENTRE of the mob (feet y + height / 2).
 *  4. A shot: `fx.shot`, `sound.play('shot')`, one ammo, a cooldown of `60 000 / rate` ms (`rate 0`: none), and the damage is
 *     queued for later. `auto` and `fixed` both draw the shot toward the target (`fixed`, the Pebble Shooter, only limits the cone
 *     to the way the block faces). A mine blast hurts every ground
 *     mob within `radius` of the mine at once (`fx.blast`) and changes no block but its own.
 *  5. A mob at 0 hit points is removed by the book (puff) and its drop goes to player 0 with a merged "+1 Bone" toast.
 *  6. A defence with 0 ammo left is swapped to its gray (`empty`) variant, facing kept. The first one in a world also says how
 *     to fill it again (`told` in the ammo record).
 *
 * A won wave fills every defence again (`refill()`, called by `rules/index.ts`): gray ones are swapped back, partial entries are dropped.
 * A lost wave does not (the child digs them up himself, B8).
 *
 * Multiplayer (spec C section 9): ONE `Defences` serves the whole world, and the `book` is the WORLD view: a friend's defences shoot at every
 * mob. What changes is who gets what. A drop, its toast and the `give` go to the OWNER OF THE MOB (the roster id on `Mob.owner`), even when a
 * friend's defence killed it. The fight sounds (shot, hit, pop) go through `playFight` (the mob owner at full gain, the others at half).
 * A defence's own owner is the owner of the kingdom whose box holds it (`DefenceOwners.ownerAt`); only the "empty" toast and its `told`
 * flag use it: per owner, and none for a defence outside every box. A win refills only the defences within `near.distance` of the winner's
 * treasure. A mob whose wave is frozen (`DefenceOwners.frozen`: its owner is away or held) is not a target and takes no hit.
 * Solo passes no `DefenceOwners`: the owner of everything is the player 0 and nothing is frozen, as in spec B.
 *
 * Ammo: `slots` holds the defences that were shot (a full defence has no slot). The record in the pack storage key `ammo`
 * is `{ v: 1, e: [[x, y, z, left], ...], told?: true }`: only defences with some ammo left but not full (a gray block IS the
 * empty state). It is written by `flush()` only, and `flush()` is called: when a defence runs empty, when a defence that had a
 * partial entry (or lost one since the last write) is put down again, by the host through `onLeave` / `dispose`, and by the
 * director when a wave ends. It writes nothing when nothing changed, so an idle game does no write. An entry whose block is
 * gone is dropped when the pack goes on. A bad record reads as an empty one. Closing the game mid-wave never wrote: the
 * defences are full again on load (B6).
 */
import type { BlockEdit, Cell, ModApi } from '../../../src/mods/types';
import { defenceDefs, type DefenceDef } from '../defences';
import type { Mob, MobBook } from './mob-book';
import { LineOfSight } from './los';
import { playFight } from './sound-policy';
import { SOUND } from '../sounds';
import type { Tuning } from '../tuning';

export type DefenceApi = Pick<ModApi, 'block' | 'blockInfo' | 'dx' | 'idOf' | 'variant' | 'withVariant' | 'setBlock' | 'tracked' | 'give' | 'toast' | 'storage' | 'playerStorage' | 'players' | 'now' | 'fx' | 'sound'>;

/** What the composer tells the defences about the owners of a multiplayer world. */
export type DefenceOwners = {
	/** The roster id of the owner of the kingdom that holds the cell, or null (no kingdom there, or its owner is not online). Solo: 0. */
	ownerAt(x: number, y: number, z: number): number | null;
	/** True while the mob's wave is frozen (its owner is away or held). Solo: false. */
	frozen(m: Mob): boolean;
};
const SOLO_OWNERS: DefenceOwners = { ownerAt: () => 0, frozen: () => false };

/** Where a win refills: the defences within `distance` blocks (horizontal, wrap-aware) of the cell (x, z). */
export type RefillNear = { x: number; z: number; distance: number };

export type Defences = {
	/** One mod tick (100 ms of mod time). */
	tick(): void;
	/** Forward the host's `onBlockEdit`: a placed defence is full, a removed one forgets its ammo, a turn changes nothing. */
	onBlockEdit(e: BlockEdit): void;
	/** Write the ammo record if it changed. Call it when a wave ends. */
	flush(): void;
	/**
	 * Every defence in a loaded cell is full again: a gray one turns back to its loaded block (facing kept), a half-used one forgets its
	 * count, and the record is written. Call it when a wave is WON, so a child never has to dig a turret up to fill it. No toast.
	 * With `near` (multiplayer) only the defences within `near.distance` of the winner's treasure are filled; the others keep their state.
	 */
	refill(near?: RefillNear): void;
	/** The pack is going: write the ammo record. */
	onLeave(): void;
	/** Write the ammo record and stop reacting (shots in the air never land). */
	dispose(): void;
};

/** The pack storage key of the ammo record (frozen at release, B12). */
export const AMMO_KEY = 'ammo';
/** The key of a player's scope that says he was told about an empty defence (multiplayer; the solo player keeps `told` in the ammo record). */
export const TOLD_KEY = 'told';
/** The merge key of a drop toast: "+1 Bone", then "+2 Bone" reads "+3 Bone". */
export const dropToastKey = (item: string): string => `drop:${item}`;
export const dropText = (count: number, label: string): string => `+${count} ${label}`;
/** Told once per world, the first time any defence is empty. */
export const emptyText = (label: string): string => `${label} is empty. Dig it up and put it down again.`;

/** The facing 0..3 (N, E, S, W) as a horizontal direction; -z is north. */
const FACING_X = [0, 1, 0, -1], FACING_Z = [-1, 0, 1, 0];
/** The key of a cell in one number (x and z are below 512, y below 256 in every world). */
const cellKey = (x: number, y: number, z: number): number => (y * 512 + z) * 512 + x;
/** A mob's feet are on the top face of its block: allow float error when taking the feet cell. */
const FEET_EPS = 1e-3;
const EPS = 1e-9;

type Row = {
	def: DefenceDef;
	/** The gray variant: it does nothing. */
	empty: boolean;
	/** The id of this variant turned gray (facing kept). */
	emptyId: number;
	fx: number; fz: number;
	cosCone: number;
};

/** Per-cell state of a defence that has fired (or has a partial ammo entry). A full defence that never fired has none. */
type Slot = { x: number; y: number; z: number; left: number; full: number; nextAt: number };

/** A shot in the air. (x, y, z) is the point it was aimed at: the target's body centre when it fired. */
type Shot = { at: number; id: number; def: DefenceDef; x: number; y: number; z: number };

/** `defs` is for tests: the rows to run (default: the five of `defenceDefs(tuning)`). `owners` is for multiplayer (default: solo). */
export function createDefences(api: DefenceApi, tuning: Tuning, book: MobBook, defs: readonly DefenceDef[] = defenceDefs(tuning), owners: DefenceOwners = SOLO_OWNERS): Defences {
	const rows = new Map<number, Row>();
	for (const def of defs) {
		const base = api.idOf(def.block);
		if (base < 0) continue;
		// A row is the item id and up to 7 more (facings, gray copies). Only ids that say they belong to this row count.
		for (let id = base; id < base + 8; id++) {
			const v = api.variant(id);
			if (v === null || v.base !== base) continue;
			const f = v.facing ?? 0;
			const cone = def.trigger.kind === 'sight' ? def.trigger.coneDeg : 0;
			rows.set(id, {
				def, empty: v.empty, emptyId: api.withVariant(id, { empty: true }),
				fx: v.facing === null ? 0 : FACING_X[f], fz: v.facing === null ? 0 : FACING_Z[f],
				cosCone: Math.cos((cone * Math.PI) / 180),
			});
		}
	}

	// The Treasure Block and every defence block of the pack are see-through for the line of sight (a shooter behind the treasure still
	// fires); walls and ground still block. `rows` holds every id of every defence row (all facings, full and gray).
	const seeThrough = new Set<number>(rows.keys());
	const treasureId = api.idOf('treasure_block');
	if (treasureId >= 0) seeThrough.add(treasureId);
	const los = new LineOfSight(api, tuning.combat.losStep, seeThrough);
	const slots = new Map<number, Slot>();
	/** Keys that lost an ammo entry since the last write: putting a defence down there again is a refill that must be written. */
	const forgotten = new Set<number>();
	const pending: Shot[] = [];
	let dirty = false, told = false, off = false;
	/** Multiplayer: the owners that were told once that a defence is empty (read from their storage scope the first time). Owner 0 uses `told`. */
	const toldBy = new Map<number, boolean>();

	// Scratch for one tick: the tracked cells and the candidate mobs of one defence.
	const cells: (Cell & { id: number })[] = [];
	let candIdx = new Int32Array(32), candDist = new Float64Array(32);

	/** Is this mob of a kind the defence can hit? Walkers and climbers are ground; flyers are air. */
	const canHit = (def: DefenceDef, m: Mob): boolean => def.targets.includes(m.def.move === 'flyer' ? 'air' : 'ground');

	// ---- storage ----

	/** Reads the ammo record. An entry stays only when its cell is a tracked defence of a row that has ammo and has some left. */
	function load(): void {
		const raw = api.storage.get(AMMO_KEY) as { v?: unknown; e?: unknown; told?: unknown } | null | undefined;
		if (raw === null || typeof raw !== 'object' || raw.v !== 1) return;
		told = raw.told === true;
		if (!Array.isArray(raw.e)) return;
		const at = new Map<number, number>();
		for (const c of api.tracked()) at.set(cellKey(c.x, c.y, c.z), c.id);
		for (const e of raw.e as unknown[]) {
			if (!Array.isArray(e) || e.length !== 4 || !e.every((n) => Number.isInteger(n))) { dirty = true; continue; }
			const [x, y, z, left] = e as number[];
			const key = cellKey(x, y, z);
			const id = at.get(key);
			// The tracked id is the one the cell had; the block itself decides when the chunk is loaded.
			const now = id === undefined ? -1 : api.block(x, y, z);
			const row = id === undefined ? undefined : rows.get(now >= 0 ? now : id);
			if (row === undefined || row.empty || row.def.ammo <= 0 || left < 1 || left >= row.def.ammo || slots.has(key)) { dirty = true; continue; }
			slots.set(key, { x, y, z, left, full: row.def.ammo, nextAt: 0 });
		}
	}

	function record(): { v: 1; e: number[][]; told?: true } {
		const e: number[][] = [];
		for (const s of slots.values()) if (s.full > 0 && s.left >= 1 && s.left < s.full) e.push([s.x, s.y, s.z, s.left]);
		return told ? { v: 1, e, told: true } : { v: 1, e };
	}

	/** Drops the slots whose block is not a defence any more (the write was too big: spec B 6, storage failure). */
	function pruneOrphans(): void {
		for (const [key, s] of slots) {
			const id = api.block(s.x, s.y, s.z);
			if (id >= 0 && !rows.has(id)) slots.delete(key);
		}
	}

	function write(): boolean {
		let rec = record();
		const put = (): boolean => (rec.e.length === 0 && !rec.told ? api.storage.set(AMMO_KEY, undefined) : api.storage.set(AMMO_KEY, rec));
		if (put()) return true;
		pruneOrphans();
		rec = record();
		return put();
	}

	function flush(): void {
		if (!dirty) return;
		if (write()) {
			dirty = false;
			forgotten.clear();
		}
	}

	// ---- hits ----

	/** One hit on a mob: the flash or the pop, and the drop when it falls. */
	function hit(m: Mob, amount: number): void {
		const half = m.def.height * 0.5;
		const r = book.hurt(m.id, amount);
		if (r === null) return;
		if (!r.killed) {
			playFight(api, m.owner, SOUND.hit, m.x, m.y + half, m.z);
			return;
		}
		playFight(api, m.owner, SOUND.pop, m.x, m.y + half, m.z);
		const d = m.def.drop;
		// The drop goes to the owner of the mob, whoever's defence killed it.
		if (api.give(m.owner, d.item, d.count, { hotbar: false })) api.toast(m.owner, dropText(d.count, d.label), { merge: dropToastKey(d.item) });
	}

	function land(now: number): void {
		let w = 0;
		for (let r = 0; r < pending.length; r++) {
			const p = pending[r];
			if (p.at > now) { pending[w++] = p; continue; }
			if (p.def.payload.kind !== 'projectile') continue;
			const { damage, splash } = p.def.payload;
			const target = book.get(p.id);
			// A shot at a frozen mob stays in the air until its wave resumes.
			if (target !== undefined && owners.frozen(target)) { pending[w++] = p; continue; }
			if (target !== undefined && target.hp > 0) hit(target, damage);
			if (splash !== undefined && splash > 0) {
				const r2 = splash * splash;
				for (const m of book.all()) {
					if (m.id === p.id || !canHit(p.def, m) || owners.frozen(m)) continue;
					const ddx = api.dx(p.x, m.x), ddy = m.y + m.def.height * 0.5 - p.y, ddz = m.z - p.z;
					if (ddx * ddx + ddy * ddy + ddz * ddz <= r2) hit(m, damage);
				}
			}
		}
		pending.length = w;
	}

	// ---- one defence ----

	/** Takes one ammo after a shot (all of it for a mine that blows itself up). At 0 the defence is turned gray. */
	function spend(row: Row, slot: Slot, all: boolean): void {
		if (slot.full <= 0) return;
		slot.left = all ? 0 : slot.left - 1;
		dirty = true;
		if (slot.left > 0) return;
		turnGray(row, slot);
	}

	/**
	 * The first empty defence of an owner says how to fill it again, once. The owner is the one of the kingdom that holds the defence (solo: 0);
	 * a defence outside every kingdom has none and says nothing. Owner 0 keeps `told` in the ammo record; the others in their own scope.
	 */
	function tellEmpty(row: Row, owner: number | null): void {
		if (owner === null) return;
		if (owner === 0) {
			if (told) return;
			told = true;
		} else {
			let was = toldBy.get(owner);
			if (was === undefined) toldBy.set(owner, (was = api.playerStorage(owner).get(TOLD_KEY) === true));
			if (was) return;
			toldBy.set(owner, true);
			api.playerStorage(owner).set(TOLD_KEY, true);
		}
		api.toast(owner, emptyText(row.def.label));
	}

	/** The gray swap (also retried every tick while the world refuses it). */
	function turnGray(row: Row, slot: Slot): void {
		if (!api.setBlock(slot.x, slot.y, slot.z, row.emptyId)) return;
		slots.delete(cellKey(slot.x, slot.y, slot.z));
		dirty = true;
		tellEmpty(row, owners.ownerAt(slot.x, slot.y, slot.z));
		flush();
	}

	/** A won wave: every defence in a loaded cell is full again (see `Defences.refill`). */
	function refill(near?: RefillNear): void {
		if (off) return;
		for (const c of api.tracked()) {
			if (near !== undefined && Math.hypot(api.dx(c.x + 0.5, near.x + 0.5), c.z - near.z) > near.distance) continue;
			const id = api.block(c.x, c.y, c.z);
			const row = rows.get(id);   // -1 (a cell that is not loaded) is no row: it keeps its state
			if (row === undefined) continue;
			if (row.empty) api.setBlock(c.x, c.y, c.z, api.withVariant(id, { empty: false }));   // a refused swap shows again at the next win
			if (slots.delete(cellKey(c.x, c.y, c.z))) dirty = true;
		}
		flush();
	}

	function slotOf(row: Row, key: number, x: number, y: number, z: number): Slot {
		let s = slots.get(key);
		if (s === undefined) {
			s = { x, y, z, left: row.def.ammo, full: row.def.ammo, nextAt: 0 };
			slots.set(key, s);
		}
		return s;
	}

	function coolDown(row: Row, slot: Slot, now: number): void {
		slot.nextAt = row.def.rate > 0 ? now + 60000 / row.def.rate : 0;
	}

	/** The nearest mob this defence can shoot, or null. (cx, cy, cz) is its cell. */
	function pickTarget(row: Row, mobs: readonly Mob[], cx: number, cy: number, cz: number): Mob | null {
		const t = row.def.trigger;
		if (t.kind === 'touch') return null;
		const mx = cx + 0.5, my = cy + 0.5, mz = cz + 0.5;
		const r2 = t.range * t.range;
		if (candIdx.length < mobs.length) { candIdx = new Int32Array(mobs.length * 2); candDist = new Float64Array(mobs.length * 2); }
		let n = 0;
		for (let i = 0; i < mobs.length; i++) {
			const m = mobs[i];
			if (m.hp <= 0 || !canHit(row.def, m) || owners.frozen(m)) continue;
			const dx = api.dx(mx, m.x), dz = m.z - mz, dy = m.y + m.def.height * 0.5 - my;
			const d2 = dx * dx + dy * dy + dz * dz;
			if (d2 > r2) continue;
			if (t.kind === 'sight') {
				if (Math.abs(dy) > t.vertical) continue;
				const h2 = dx * dx + dz * dz;
				if (h2 < EPS) continue;
				// The bearing is within the half angle when cos(angle) = dot / |h| is at least cos(cone).
				if (dx * row.fx + dz * row.fz < row.cosCone * Math.sqrt(h2) - EPS) continue;
			}
			// insertion sort by distance, nearest first
			let k = n++;
			while (k > 0 && candDist[k - 1] > d2) { candDist[k] = candDist[k - 1]; candIdx[k] = candIdx[k - 1]; k--; }
			candDist[k] = d2; candIdx[k] = i;
		}
		const needLine = t.kind === 'sight' || t.needLine !== false;
		for (let k = 0; k < n; k++) {
			const m = mobs[candIdx[k]];
			if (!needLine) return m;
			const bx = mx + api.dx(mx, m.x);
			if (los.clear(mx, my, mz, bx, m.y + m.def.height * 0.5, m.z, bx, m.y + FEET_EPS, m.z)) return m;
		}
		return null;
	}

	function shoot(row: Row, slot: Slot, m: Mob, cx: number, cy: number, cz: number, now: number): void {
		const p = row.def.payload;
		if (p.kind !== 'projectile') return;
		const mx = cx + 0.5, my = cy + 0.5, mz = cz + 0.5;
		const tx = mx + api.dx(mx, m.x), ty = m.y + m.def.height * 0.5, tz = m.z;
		const dist = Math.sqrt((tx - mx) * (tx - mx) + (ty - my) * (ty - my) + (tz - mz) * (tz - mz));
		api.fx.shot({ x: mx, y: my, z: mz }, { x: tx, y: ty, z: tz }, p.arc === undefined ? { speed: p.speed, look: p.look } : { speed: p.speed, look: p.look, arc: p.arc });
		playFight(api, m.owner, SOUND.shot, mx, my, mz);
		pending.push({ at: now + (dist / p.speed) * 1000, id: m.id, def: row.def, x: m.x, y: ty, z: tz });
		coolDown(row, slot, now);
		spend(row, slot, false);
	}

	/** True when this ground mob stands on the mine or next to it on the same level. */
	function touching(cx: number, cy: number, cz: number, m: Mob): boolean {
		const fx = Math.floor(api.dx(cx, m.x)), fz = Math.floor(m.z) - cz, fy = Math.floor(m.y - cy + FEET_EPS);
		if (fy === 1) return fx === 0 && fz === 0;
		if (fy !== 0) return false;
		return (fz === 0 && (fx === 1 || fx === -1)) || (fx === 0 && (fz === 1 || fz === -1));
	}

	function blast(row: Row, slot: Slot, cx: number, cy: number, cz: number, now: number): void {
		const p = row.def.payload;
		if (p.kind !== 'blast') return;
		const mx = cx + 0.5, my = cy + 0.5, mz = cz + 0.5;
		api.fx.blast(mx, my, mz, { radius: p.radius });
		const r2 = p.radius * p.radius;
		for (const m of book.all()) {
			if (!canHit(row.def, m) || owners.frozen(m)) continue;
			const dx = api.dx(mx, m.x), dz = m.z - mz, dy = m.y + m.def.height * 0.5 - my;
			if (dx * dx + dy * dy + dz * dz <= r2) hit(m, p.damage);
		}
		coolDown(row, slot, now);
		spend(row, slot, p.selfDestruct === true);
	}

	function tick(): void {
		if (off) return;
		const now = api.now();
		if (pending.length > 0) land(now);
		if (book.count() === 0) return;
		let n = 0;
		for (const c of api.tracked()) cells[n++] = c;
		const mobs = book.all();
		for (let i = 0; i < n; i++) {
			const c = cells[i];
			const id = api.block(c.x, c.y, c.z);
			const row = rows.get(id);   // -1 (a cell that is not loaded) is no row
			if (row === undefined || row.empty) continue;
			const key = cellKey(c.x, c.y, c.z);
			const known = slots.get(key);
			if (known !== undefined) {
				if (known.full > 0 && known.left <= 0) { turnGray(row, known); continue; }   // the world refused the swap: try again
				if (known.nextAt > now) continue;
			}
			if (row.def.trigger.kind === 'touch') {
				for (let k = 0; k < mobs.length; k++) {
					const m = mobs[k];
					if (m.hp <= 0 || !canHit(row.def, m) || owners.frozen(m) || !touching(c.x, c.y, c.z, m)) continue;
					blast(row, known ?? slotOf(row, key, c.x, c.y, c.z), c.x, c.y, c.z, now);
					break;
				}
				continue;
			}
			const target = pickTarget(row, mobs, c.x, c.y, c.z);
			if (target !== null) shoot(row, known ?? slotOf(row, key, c.x, c.y, c.z), target, c.x, c.y, c.z, now);
		}
	}

	function onBlockEdit(e: BlockEdit): void {
		if (off || e.kind === 'overflow') return;
		const newRow = rows.get(e.newId);
		const key = cellKey(e.x, e.y, e.z);
		if (newRow === undefined) {
			// Mined, blasted, replaced by something else: the ammo of this cell is gone.
			const s = slots.get(key);
			if (s === undefined) return;
			slots.delete(key);
			if (s.full > 0 && s.left >= 1 && s.left < s.full) { forgotten.add(key); dirty = true; }
			return;
		}
		if (e.kind !== 'place' && e.kind !== 'replace') return;   // a turn (rotate) changes nothing
		// Put down (or put over another block): a full defence. If it had a saved entry, the entry goes: write that.
		const s = slots.get(key);
		slots.delete(key);
		if ((s !== undefined && s.full > 0 && s.left >= 1 && s.left < s.full) || forgotten.has(key)) {
			dirty = true;
			flush();
		}
	}

	load();
	// A bad record, or one with entries for blocks that are gone, is not rewritten now (an idle game writes nothing): the next flush does it.

	return {
		tick,
		onBlockEdit,
		flush,
		refill,
		onLeave: flush,
		dispose() {
			if (off) return;
			flush();
			off = true;   // nothing lands, fires or writes after this
		},
	};
}
