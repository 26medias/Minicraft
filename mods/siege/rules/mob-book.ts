/**
 * The live mobs of one world (spec B 6 and 8, spec C section 9). One place holds them: the mob AI adds, moves and removes, the defences read
 * and hurt. The engine only draws a pose (`api.mobs`); everything the rules know about a mob (hp, wave, gate, owner) lives here.
 * Positions are the FEET of the mob, with a canonical x.
 *
 * Multiplayer: every mob has an owner (the roster id of the player whose treasure it walks to; solo: 0). The book itself is the WORLD view
 * (the defences read it: a friend's defences shoot at every mob). A siege gets `book.view(owner)`: the same calls, limited to its own mobs,
 * so its count, its win test and its "N left" never see a friend's wave. Only the cap of 20 live mobs reads the world total (`worldCount`).
 */
import type { ModApi } from '../../../src/mods/types';
import type { MobDef } from '../mobs';

export type Mob = {
	/** The engine id from `api.mobs.spawn`. */
	id: number;
	def: MobDef;
	x: number; y: number; z: number;
	yaw: number;
	hp: number;
	/** The wave number it belongs to (1 for the first wave). */
	wave: number;
	/** The gate it came from. */
	gate: number;
	/** The roster id of its owner (solo: 0). */
	owner: number;
};

/** The calls of a siege on its mobs. `MobBook` is the world view of it (every mob), `MobBook.view(owner)` the view of one owner. */
export interface MobView {
	/** Spawns a mob for this view's owner; null when the engine refuses (box cap, no renderer). */
	add(def: MobDef, x: number, y: number, z: number, yaw: number, wave: number, gate: number): Mob | null;
	get(id: number): Mob | undefined;
	/** The live mobs of this view in the order they were added. Do not keep the array across ticks. */
	all(): readonly Mob[];
	/** The live mobs of this view. */
	count(): number;
	/** The live mobs of the whole world (the cap of 20 reads this). */
	worldCount(): number;
	move(mob: Mob, x: number, y: number, z: number, yaw: number): void;
	hurt(id: number, amount: number): { mob: Mob; killed: boolean } | null;
	remove(id: number, how: 'puff' | 'silent'): void;
	/** Removes every mob of this view without a puff. */
	clear(): void;
}

export type BookApi = Pick<ModApi, 'mobs' | 'canonX'>;

export class MobBook implements MobView {
	private readonly byId = new Map<number, Mob>();
	private readonly perOwner = new Map<number, number>();
	private list: Mob[] = [];
	private dirty = false;
	/** Counts every add and remove, so a view knows when its list is old. */
	private version = 0;

	constructor(private readonly api: BookApi) {}

	/**
	 * Spawns a mob; null when the engine refuses (box cap, no renderer). `owner` is the roster id (solo: 0); `tint` (`#rrggbb`) is the
	 * owner's colour, passed to the renderer as a hint (absent: the model's own colours).
	 */
	add(def: MobDef, x: number, y: number, z: number, yaw: number, wave: number, gate: number, owner = 0, tint?: string): Mob | null {
		const cx = this.api.canonX(x);
		const id = this.api.mobs.spawn(def.model, cx, y, z, tint === undefined ? { yaw } : { yaw, tint });
		if (id < 0) return null;
		const mob: Mob = { id, def, x: cx, y, z, yaw, hp: def.hp, wave, gate, owner };
		this.byId.set(id, mob);
		this.perOwner.set(owner, (this.perOwner.get(owner) ?? 0) + 1);
		this.dirty = true;
		this.version++;
		return mob;
	}

	/** The view of one owner: the same calls, limited to his mobs. `tint` is read at each spawn (his colour may be set after the view is made). */
	view(owner: number, tint?: () => string | undefined): MobView {
		let cache: Mob[] = [];
		let cacheAt = -1;
		return {
			add: (def, x, y, z, yaw, wave, gate) => this.add(def, x, y, z, yaw, wave, gate, owner, tint?.()),
			get: (id) => {
				const m = this.byId.get(id);
				return m !== undefined && m.owner === owner ? m : undefined;
			},
			all: () => {
				if (cacheAt !== this.version) {
					cache = this.all().filter((m) => m.owner === owner);
					cacheAt = this.version;
				}
				return cache;
			},
			count: () => this.perOwner.get(owner) ?? 0,
			worldCount: () => this.byId.size,
			move: (mob, x, y, z, yaw) => this.move(mob, x, y, z, yaw),
			hurt: (id, amount) => (this.byId.get(id)?.owner === owner ? this.hurt(id, amount) : null),
			remove: (id, how) => { if (this.byId.get(id)?.owner === owner) this.remove(id, how); },
			clear: () => { for (const m of [...this.all()]) if (m.owner === owner) this.remove(m.id, 'silent'); },
		};
	}

	get(id: number): Mob | undefined {
		return this.byId.get(id);
	}

	/** The live mobs in the order they were added. Do not keep the array across ticks. */
	all(): readonly Mob[] {
		if (this.dirty) {
			this.list = [...this.byId.values()];
			this.dirty = false;
		}
		return this.list;
	}

	count(): number {
		return this.byId.size;
	}

	worldCount(): number {
		return this.byId.size;
	}

	move(mob: Mob, x: number, y: number, z: number, yaw: number): void {
		mob.x = this.api.canonX(x);
		mob.y = y;
		mob.z = z;
		mob.yaw = yaw;
		this.api.mobs.move(mob.id, mob.x, y, z, yaw);
	}

	/**
	 * Takes `amount` hit points. A mob that is still alive flashes; a mob at 0 is removed with a puff and `killed` is true:
	 * the caller gives the drop. An unknown id (already gone) returns null.
	 */
	hurt(id: number, amount: number): { mob: Mob; killed: boolean } | null {
		const mob = this.byId.get(id);
		if (!mob) return null;
		mob.hp -= amount;
		if (mob.hp > 0) {
			this.api.mobs.hurt(id);
			return { mob, killed: false };
		}
		this.remove(id, 'puff');
		return { mob, killed: true };
	}

	remove(id: number, how: 'puff' | 'silent'): void {
		const mob = this.byId.get(id);
		if (mob === undefined) return;
		this.byId.delete(id);
		this.perOwner.set(mob.owner, (this.perOwner.get(mob.owner) ?? 1) - 1);
		this.dirty = true;
		this.version++;
		this.api.mobs.remove(id, how);
	}

	/** Removes every mob of the world without a puff (the pack is off). A siege clears only its own mobs, through its view. */
	clear(): void {
		this.byId.clear();
		this.perOwner.clear();
		this.dirty = true;
		this.version++;
		this.api.mobs.clear();
	}
}
