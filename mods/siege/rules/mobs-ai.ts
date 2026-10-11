/**
 * The mob AI of the Treasure Siege (spec B section 7, rulings B4, B5, B9, B13): spawn at a gate, find a path through the
 * navigator, walk it, mine the treasure for 10 s, and let it fall.
 *
 * Rules code. It reads and writes only through the Mod API (`api`), its `MobView` and the shared `Navigator`; it has no clock
 * (`dt` comes from the director, which takes it from `api.now()`) and spends no search time of its own (the composer calls
 * `nav.step(pool)` once per tick; this module only asks and reads).
 *
 * Multiplayer (spec C section 9): one `MobAi` serves one owner. Its mobs are the mobs of its view, its navigator keys carry the owner's tag
 * (`path:<tag>:<gate>:<kind>`; solo has no tag), its crack group is `treasure:<tag>`, and the treasure that falls is his. A fall in
 * multiplayer takes its blast radius from `mp.blastRadius` (0: the treasure alone), and the other players hear that it fell.
 *
 * How a mob lives:
 * - A mob is born at a gate cell and asks for a path from there (`path:<gate>:<kind>`). All mobs of one gate and kind share ONE
 *   request and walk the SAME `Route` (the leader's exact path, one cell at a time), until a cell of it is no longer fit.
 * - Each tick it reads its next `ai.lookAhead` cells again (liquids and lava included). A bad cell drops the mob off the route
 *   and it asks for a new path from where it stands (`path:<gate>:<kind>@x,y,z`). A block edit within 3 cells of a route makes
 *   the whole route be read again. After a result that did not reach the goal (best node, or unreachable) it waits
 *   `nav.backoffMs` (`nav.unreachableMs` when the search proved no path) before it asks again.
 * - It walks `speed * dt` along the route. A cell it needs that reads -1 (not loaded), at its feet or ahead, makes it HOLD:
 *   it stands still and none of its timers runs (ruling B5). A wave held by the director is not ticked at all.
 * - No ground under it: it falls up to `ai.fallPerTick` cells a tick and asks for a new path. A body cell with a solid block
 *   in it counts as "no outgoing edge": after `ai.noEdgeMs` it puffs. Lava at its feet puffs it at once.
 * - Stuck: its distance to the treasure has not shrunk by `ai.stuckProgress` in `ai.stuckMs`: it puffs and drops nothing.
 * - `nearTreasure`: its feet cell or head cell is face-adjacent (6-neighbourhood) to the treasure cell. The navigator's goal and
 *   the attack use this ONE shape (`Cells.near`). The nearest mob in the book mines the treasure; the others wait.
 */
import type { BlockEdit, Cell, ModApi } from '../../../src/mods/types';
import { DEFENCE_BLOCKS } from '../defences';
import type { MobDef } from '../mobs';
import { SOUND } from '../sounds';
import type { Tuning } from '../tuning';
import { Cells, LAVA, SOLID } from './cells';
import type { Mob, MobView } from './mob-book';
import type { MoveKind, Navigator } from './nav';
import { crackKey, pathKeyHead, SOLO_OWNER, type Owner } from './owner';
import { RED, Rows } from './rows';
import { playOwnerOnly } from './sound-policy';

export const ATTACK_TEXT = 'Your treasure is under attack!';
/** Added to the engine's one "treasure fell" toast when a soft fall comes right before a hard one (ruling B9). */
export const SOFT_NOTE = 'Next time it can break blocks near it.';
/** What the other players of the world read when an owner's treasure falls (multiplayer). The name is cut at 16 characters (code points: a character outside the BMP is never cut in half). */
export const friendFellText = (name: string): string => `${[...name].slice(0, 16).join('')}'s treasure fell.`;

/** What the AI needs to know of the wave it is in. `treasure` is the placed cell (canonical x). */
export type AiCtx = { wave: number; won: number; treasure: Cell };
/** `fell`: the treasure was lost this tick (the block is back in his bag). `failed`: the engine refused the fall five times in a row. */
export type AiOutcome = 'fell' | 'failed' | null;

type Route = { cells: Cell[]; reached: boolean; recheck: boolean };
type Plan = { ids: Set<number>; base: string | null };
type St = {
	mob: Mob;
	route: Route | null;
	/** Index in `route.cells` of the cell the mob is on (or leaves), and how far along the edge to the next cell (0..1). */
	idx: number;
	t: number;
	planKey: string | null;
	/** Run clock before which the mob asks for no new path. */
	waitUntil: number;
	hold: boolean;
	noEdgeMs: number;
	sinceBestMs: number;
	bestDist: number;
};

/** A block edit this near a route makes the route be read again. */
const EDIT_REACH = 3;
/** More edits than this in one tick (a blast) make every route be read again, whatever the distance. */
const EDIT_STORM = 32;
/** The fall is tried this many times, then given up (a stale record the engine refuses for good). */
const FALL_TRIES = 5;

const routeKey = (tag: string, gate: number, def: MobDef): string => `${pathKeyHead(tag, gate)}:${def.move === 'climber' ? 'climber' : 'walker'}${def.height === 2 ? '' : `:${def.height}`}`;
const kindOf = (def: MobDef): MoveKind => (def.move === 'climber' ? 'climber' : 'walker');
const sameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

export class MobAi {
	private readonly states = new Map<number, St>();
	private readonly plans = new Map<string, Plan>();
	private readonly gateRoutes = new Map<string, Route>();
	private gateCells: Cell[] = [];
	private readonly rows: Rows;
	/** The run clock (ms of ticks this AI has been given): every wait is measured on it. */
	private r = 0;
	private treasure: Cell = { x: 0, y: 0, z: 0 };
	private attacker: number | null = null;
	private progress = 0;
	private stage = -1;
	private fallTries = 0;
	private edits = 0;
	private allRecheck = false;

	constructor(
		private readonly api: ModApi,
		private readonly tuning: Tuning,
		private readonly book: MobView,
		private readonly nav: Navigator,
		private readonly cells: Cells,
		/** The player whose treasure these mobs walk to (default: the solo player). */
		private readonly owner: Owner = SOLO_OWNER,
	) {
		this.rows = new Rows(api, owner.id);
	}

	/** Mobs of the book the AI is driving. */
	live(): number {
		return this.book.count();
	}

	/** Seconds of attack so far, in ms (0 when nobody mines). For tests and the HUD. */
	attackMs(): number {
		return this.progress;
	}

	/**
	 * Spawns a mob of `def` at the feet cell `gate` (gate number `gateIdx`) for wave `wave`. False when the engine refuses
	 * (the box cap): the director queues it again. The mob faces the treasure.
	 */
	spawn(def: MobDef, gateIdx: number, gate: Cell, wave: number): boolean {
		this.gateCells[gateIdx] = gate;
		const dx = this.api.dx(gate.x + 0.5, this.treasure.x + 0.5), dz = this.treasure.z - gate.z;
		const mob = this.book.add(def, gate.x + 0.5, gate.y, gate.z + 0.5, Math.atan2(-dx, -dz), wave, gateIdx);
		if (mob === null) return false;
		this.states.set(mob.id, { mob, route: null, idx: 0, t: 0, planKey: null, waitUntil: 0, hold: false, noEdgeMs: 0, sinceBestMs: 0, bestDist: this.distTo(mob) });
		return true;
	}

	/** The treasure cell the paths lead to (set when a wave starts; it does not move during a wave). */
	setTreasure(t: Cell): void {
		this.treasure = { x: t.x, y: t.y, z: t.z };
	}

	onBlockEdit(e: BlockEdit): void {
		if (this.states.size === 0 || e.kind === 'rotate') return;
		if (e.kind === 'overflow' || ++this.edits > EDIT_STORM) {
			this.allRecheck = true;
			return;
		}
		for (const route of this.liveRoutes()) {
			if (route.recheck) continue;
			for (const c of route.cells) {
				if (Math.abs(this.api.dx(c.x, e.x)) <= EDIT_REACH && Math.abs(c.y - e.y) <= EDIT_REACH && Math.abs(c.z - e.z) <= EDIT_REACH) {
					route.recheck = true;
					break;
				}
			}
		}
	}

	/**
	 * One tick of the wave. `dt` is the mod time of this tick in ms (the director passes 0 ticks while it holds the wave: it simply
	 * does not call). Moves every mob, picks the miner and runs its timer. Returns `fell` when the treasure was lost.
	 */
	tick(dt: number, ctx: AiCtx): AiOutcome {
		this.r += dt;
		this.setTreasure(ctx.treasure);
		if (this.allRecheck) for (const route of this.liveRoutes()) route.recheck = true;
		for (const [id, st] of this.states) {
			if (this.book.get(id) === undefined) {
				this.states.delete(id);
				this.plans.get(st.planKey ?? '')?.ids.delete(id);
			}
		}
		this.collectPlans();
		for (const m of [...this.book.all()]) {
			const st = this.states.get(m.id);
			if (st !== undefined && this.book.get(m.id) !== undefined) this.stepMob(st, dt);
		}
		const out = this.attack(dt, ctx);
		for (const route of this.liveRoutes()) route.recheck = false;
		this.allRecheck = false;
		this.edits = 0;
		return out;
	}

	/** Removes every mob (`how`: with a puff or silently), forgets every path and clears the attack. The wave is over. */
	endWave(how: 'puff' | 'silent'): void {
		for (const m of [...this.book.all()]) this.book.remove(m.id, how);
		this.states.clear();
		for (const key of this.plans.keys()) this.nav.invalidate(key);
		this.plans.clear();
		this.gateRoutes.clear();
		this.gateCells = [];
		this.resetAttack();
		this.fallTries = 0;
		this.allRecheck = false;
		this.edits = 0;
	}

	/** Takes the attack down: the cracks on the treasure and its HUD row. `force` also clears what the host may still hold. */
	clearDrawn(): void {
		if (this.stage >= 0) this.api.fx.cracks(crackKey(this.owner.tag), null, 0);
		this.stage = -1;
		this.rows.force('attack');
	}

	// ---- one mob ----

	private stepMob(st: St, dt: number): void {
		const m = st.mob, def = m.def, H = def.height, climber = def.move === 'climber';
		st.hold = false;
		const cx = Math.floor(m.x), cy = Math.floor(m.y + 1e-6), cz = Math.floor(m.z);
		const own = this.cells.stand(cx, cy, cz, H, climber);
		if (own === 'hold') {
			st.hold = true; // ruling B5: a cell it needs reads -1; it stands still and no timer runs
			return;
		}
		if (this.cells.cls(cx, cy, cz) === LAVA) {
			this.book.remove(m.id, 'puff');
			return;
		}
		if (this.cells.blocked(cx, cy, cz, H)) {
			// A block stands in its body: no outgoing edge. After noEdgeMs it puffs, counted as beaten, no drop.
			st.noEdgeMs += dt;
			if (st.noEdgeMs >= this.tuning.ai.noEdgeMs) this.book.remove(m.id, 'puff');
			return;
		}
		st.noEdgeMs = 0;
		if (own !== 'ok' && this.cells.cls(cx, cy - 1, cz) !== SOLID) {
			this.fall(st, cx, cy, cz);
			return;
		}
		if (this.cells.near(cx, cy, cz, H, this.treasure)) {
			return; // it is at the goal (the miner is picked by `attack`): no stuck clock for a mob that has arrived
		}
		if (st.route !== null && st.idx + 1 >= st.route.cells.length) st.route = null; // the route ended short of the goal
		if (st.route === null) this.ensurePlan(st);
		if (st.route === null) {
			this.progressOf(st, dt);
			return;
		}
		// The next cells are read again every tick (a whole route after a block edit near it).
		const cs = st.route.cells;
		const last = st.route.recheck ? cs.length - 1 : Math.min(cs.length - 1, st.idx + this.tuning.ai.lookAhead);
		for (let i = st.idx + 1; i <= last; i++) {
			const s = this.cells.stand(cs[i].x, cs[i].y, cs[i].z, H, climber);
			if (s === 'bad') {
				this.dropRoute(st);
				this.ensurePlan(st);
				this.progressOf(st, dt);
				return;
			}
			if (s === 'hold' && i === st.idx + 1) {
				st.hold = true;
				return;
			}
		}
		this.walk(st, (def.speed * dt) / 1000);
		this.progressOf(st, dt);
	}

	/** Stuck rule: no `stuckProgress` of closing in on the treasure in `stuckMs` removes the mob without a drop. */
	private progressOf(st: St, dt: number): void {
		const d = this.distTo(st.mob);
		if (d < st.bestDist - this.tuning.ai.stuckProgress) {
			st.bestDist = d;
			st.sinceBestMs = 0;
		} else {
			st.sinceBestMs += dt;
			if (st.sinceBestMs >= this.tuning.ai.stuckMs) this.book.remove(st.mob.id, 'puff');
		}
	}

	private distTo(m: Mob): number {
		const t = this.treasure;
		return Math.hypot(this.api.dx(m.x, t.x + 0.5), m.y - t.y, m.z - (t.z + 0.5));
	}

	/** Gravity: down to `fallPerTick` cells, then a new path from where it lands. Past the bottom of the world it puffs. */
	private fall(st: St, cx: number, cy: number, cz: number): void {
		const m = st.mob;
		let y = cy;
		for (let n = 0; n < this.tuning.ai.fallPerTick; n++) {
			const below = this.cells.cls(cx, y - 1, cz);
			if (below === SOLID) break;
			y--;
			if (y <= 1) {
				this.book.remove(m.id, 'puff');
				return;
			}
		}
		this.dropRoute(st);
		this.book.move(m, m.x, y, m.z, m.yaw);
	}

	private dropRoute(st: St): void {
		if (st.route !== null) {
			for (const [k, r] of this.gateRoutes) if (r === st.route) this.gateRoutes.delete(k);
		}
		st.route = null;
		st.idx = 0;
		st.t = 0;
	}

	// ---- walking ----

	private walk(st: St, dist: number): void {
		const route = st.route!, cs = route.cells, m = st.mob;
		let ddx = 0, ddz = 0, hlen = 0, drop = false;
		while (dist > 1e-9 && st.idx + 1 < cs.length) {
			const a = cs[st.idx], b = cs[st.idx + 1];
			ddx = this.api.dx(a.x, b.x);
			ddz = b.z - a.z;
			hlen = Math.hypot(ddx, ddz);
			const len = hlen > 0 ? hlen : Math.abs(b.y - a.y) || 1;
			const need = (1 - st.t) * len;
			if (dist >= need) {
				dist -= need;
				st.idx++;
				st.t = 0;
				if (st.idx + 1 < cs.length) {
					// Entering a new edge: the cell beyond is read again, so a mob never walks into a cell that reads -1 or that went bad.
					const n = cs[st.idx + 1], s = this.cells.stand(n.x, n.y, n.z, m.def.height, m.def.move === 'climber');
					if (s !== 'ok') {
						drop = s === 'bad';
						dist = 0;
					}
				}
			} else {
				st.t += dist / len;
				dist = 0;
			}
		}
		const a = cs[st.idx], b = cs[Math.min(st.idx + 1, cs.length - 1)];
		ddx = this.api.dx(a.x, b.x);
		ddz = b.z - a.z;
		hlen = Math.hypot(ddx, ddz);
		const x = a.x + 0.5 + ddx * st.t, z = a.z + 0.5 + ddz * st.t;
		// A step up or down happens when the mob crosses into the next cell (so its feet cell and its height always agree);
		// a climber's vertical edge is a smooth climb.
		const inNext = Math.floor(this.api.canonX(x)) === b.x && Math.floor(z) === b.z;
		const y = hlen > 0 ? (inNext ? b.y : a.y) : a.y + (b.y - a.y) * st.t;
		const yaw = hlen > 0 ? Math.atan2(-ddx, -ddz) : m.yaw;
		this.book.move(m, x, y, z, yaw);
		if (drop) this.dropRoute(st);
	}

	// ---- paths ----

	/** Joins the shared route of its gate when that is still fit, else asks the navigator (one request per key). */
	private ensurePlan(st: St): void {
		if (st.planKey !== null || this.r < st.waitUntil) return;
		const m = st.mob, def = m.def;
		const from: Cell = { x: Math.floor(m.x), y: Math.floor(m.y + 1e-6), z: Math.floor(m.z) };
		const gate = this.gateCells[m.gate];
		const base = routeKey(this.owner.tag, m.gate, def);
		const atGate = gate !== undefined && sameCell(from, gate);
		if (atGate) {
			const shared = this.gateRoutes.get(base);
			if (shared !== undefined) {
				if (this.fit(shared, def)) {
					st.route = shared;
					st.idx = 0;
					st.t = 0;
					return;
				}
				this.gateRoutes.delete(base);
			}
		}
		const key = atGate ? base : `${base}@${from.x},${from.y},${from.z}`;
		const H = def.height === 2 ? 2 : 1;
		const T = this.treasure, cells = this.cells;
		this.nav.request(key, kindOf(def), from, (c) => cells.near(c.x, c.y, c.z, H, T), { x: T.x, y: T.y, z: T.z }, H);
		st.planKey = key;
		let plan = this.plans.get(key);
		if (plan === undefined) this.plans.set(key, (plan = { ids: new Set(), base: atGate ? base : null }));
		plan.ids.add(m.id);
	}

	/** A shared route is fit when no cell of it is `bad` now (an unloaded cell is not). */
	private fit(route: Route, def: MobDef): boolean {
		const climber = def.move === 'climber';
		for (const c of route.cells) if (this.cells.stand(c.x, c.y, c.z, def.height, climber) === 'bad') return false;
		return true;
	}

	private collectPlans(): void {
		const { backoffMs, unreachableMs } = this.tuning.nav;
		for (const [key, plan] of [...this.plans]) {
			if (plan.ids.size === 0) {
				this.nav.invalidate(key); // every mob that asked is gone: free the search
				this.plans.delete(key);
				continue;
			}
			const res = this.nav.result(key);
			if (res === undefined) continue;
			this.nav.invalidate(key);
			this.plans.delete(key);
			const route: Route | null = res.path.length >= 1 ? { cells: res.path, reached: res.reached, recheck: false } : null;
			if (route !== null && plan.base !== null) this.gateRoutes.set(plan.base, route);
			const wait = res.reached ? 0 : res.unreachable ? Math.max(unreachableMs, backoffMs) : backoffMs;
			for (const id of plan.ids) {
				const st = this.states.get(id);
				if (st === undefined) continue;
				st.planKey = null;
				st.route = route;
				st.idx = 0;
				st.t = 0;
				st.waitUntil = this.r + (route === null ? backoffMs : wait);
			}
		}
	}

	private liveRoutes(): Set<Route> {
		const set = new Set<Route>(this.gateRoutes.values());
		for (const st of this.states.values()) if (st.route !== null) set.add(st.route);
		return set;
	}

	// ---- the attack and the fall ----

	/** The miner: the first mob in the book that is near the treasure and not holding. His timer runs `attackMs`. */
	private attack(dt: number, ctx: AiCtx): AiOutcome {
		let miner: St | undefined = this.attacker === null ? undefined : this.states.get(this.attacker);
		if (miner !== undefined && (this.book.get(miner.mob.id) === undefined || !this.isNear(miner.mob))) miner = undefined;
		if (miner === undefined) {
			for (const m of this.book.all()) {
				const st = this.states.get(m.id);
				if (st !== undefined && !st.hold && this.isNear(m)) {
					miner = st;
					break;
				}
			}
		}
		const id = miner === undefined ? null : miner.mob.id;
		if (id !== this.attacker) {
			this.resetAttack(); // the miner died or a new one began: the progress starts again
			this.attacker = id;
		}
		if (miner === undefined) return null;
		if (miner.hold) return null;
		this.progress += dt;
		const { attackMs } = this.tuning.director;
		const stage = Math.min(9, Math.floor((this.progress / attackMs) * 10));
		if (stage !== this.stage) {
			this.api.fx.cracks(crackKey(this.owner.tag), [{ x: ctx.treasure.x, y: ctx.treasure.y, z: ctx.treasure.z }], stage);
			this.stage = stage;
		}
		this.rows.line('attack', ATTACK_TEXT, { color: RED });
		this.rows.bar('attack', this.progress / attackMs, RED);
		if (this.progress < attackMs) return null;
		return this.fell(ctx);
	}

	private isNear(m: Mob): boolean {
		return this.cells.near(Math.floor(m.x), Math.floor(m.y + 1e-6), Math.floor(m.z), m.def.height, this.treasure);
	}

	private resetAttack(): void {
		this.attacker = null;
		this.progress = 0;
		if (this.stage >= 0) {
			this.api.fx.cracks(crackKey(this.owner.tag), null, 0);
			this.stage = -1;
		}
		this.rows.clear('attack');
	}

	/**
	 * The treasure falls. SOFT (only the treasure cell, no blast) unless this is wave `blastBreaksFromWave` or later AND he has won a
	 * wave (ruling B9); then the cells are the hemisphere (the treasure's level and above, the defences kept). The note is told only after a soft fall that comes right before a hard one.
	 *
	 * Multiplayer (an owner that is not the solo player): the blast radius is `mp.blastRadius`, default 0. With radius 0 a hard fall removes the
	 * treasure alone, shows a puff instead of a blast, and tells no note (it would be false). The other players read "<Name>'s treasure fell."
	 * once the engine accepted the fall (the owner reads the engine's own toast).
	 */
	private fell(ctx: AiCtx): AiOutcome {
		const d = this.tuning.director, T = ctx.treasure;
		const mp = this.owner.id !== 0;
		const radius = mp ? this.tuning.mp.blastRadius : d.blastRadius;
		const hard = ctx.wave >= d.blastBreaksFromWave && (!d.blastNeedsWin || ctx.won >= 1);
		const note = !hard && (!d.blastNeedsWin || ctx.won >= 1) && ctx.wave + 1 >= d.blastBreaksFromWave && !(mp && radius === 0) ? SOFT_NOTE : undefined;
		this.fallTries++;
		const cells = hard && this.fallTries < 3 ? this.hemisphere(T, radius) : [{ x: T.x, y: T.y, z: T.z }];
		const ok = this.api.loseTreasure(this.owner.id, cells, note === undefined ? undefined : { note });
		if (!ok) return this.fallTries >= FALL_TRIES ? 'failed' : null;
		const cx = T.x + 0.5, cy = T.y + 0.5, cz = T.z + 0.5;
		if (hard && radius > 0) this.api.fx.blast(cx, cy, cz, { radius });
		else this.api.fx.puff(cx, cy, cz, { n: 12 });
		if (mp) for (const p of this.api.players()) if (p.id !== this.owner.id) this.api.toast(p.id, friendFellText(this.owner.name));
		playOwnerOnly(this.api, this.owner.id, SOUND.lost); // local: heard anywhere in the 50-block hold range (a positional sound is silent beyond 32)
		this.endWave('puff');
		return 'fell';
	}

	/**
	 * The treasure cell and every solid, breakable block within `radius` of it at the treasure's own level or ABOVE (a hemisphere: the ground
	 * under it stays flat). Bedrock, unloaded cells and every defence block of the pack (all five, any facing, full or gray) stay, and so
	 * does the block directly under each of them (a defence never floats over a hole). The treasure cell goes whatever stands on it.
	 */
	private hemisphere(t: Cell, radius: number): Cell[] {
		const out: Cell[] = [{ x: t.x, y: t.y, z: t.z }];
		const keep = this.defenceIds();
		const r = Math.floor(radius), r2 = radius * radius;
		for (let dx = -r; dx <= r; dx++) for (let dy = 0; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
			if ((dx === 0 && dy === 0 && dz === 0) || dx * dx + dy * dy + dz * dz > r2) continue;
			const x = this.api.canonX(t.x + dx), y = t.y + dy, z = t.z + dz;
			const id = this.api.block(x, y, z);
			if (id < 0 || keep.has(id)) continue;
			// The support of a kept defence (also one just outside the radius): the cell above holds one.
			if (keep.has(this.api.block(x, y + 1, z))) continue;
			const info = this.api.blockInfo(id);
			if (info.solid && info.hardness > 0) out.push({ x, y, z }); // hardness 0 is unbreakable (bedrock)
		}
		return out;
	}

	/** Every block id of the five defences: the item id and the other ids of its row (facings, gray copies). */
	private defenceIds(): Set<number> {
		const ids = new Set<number>();
		for (const name of DEFENCE_BLOCKS) {
			const base = this.api.idOf(name);
			if (base < 0) continue;
			for (let id = base; id < base + 8; id++) if (this.api.variant(id)?.base === base) ids.add(id);
		}
		return ids;
	}
}
