/**
 * The client's copy of the world's kingdoms (kingdoms spec §6.1). Filled from `welcome.kingdoms`, `kingdom` and
 * `kingdom-gone`, cleared on disconnect. Every write path asks it the same question (`mayEdit`), and the treasure
 * place asks `treasureRefusal`. Pure: no three.js, engine or DOM imports, so the bot SDK imports it too.
 *
 * Every query wraps x itself: callers pass x off the 0…511 range (the area cells, the highlight).
 */
import type { GeoBox } from './geotag-box';
import { boxContains, boxOverlaps, kingdomBox } from './kingdom-box';
import type { Kingdom } from './protocol';

/** Why a treasure block cannot go on a cell (kingdoms spec §4.3), in the order they are checked. */
export type TreasureRefusal = 'not-multiplayer' | 'already-own' | 'foreign' | 'overlap';

const SIZE = 512;
const wrapX = (x: number) => ((x % SIZE) + SIZE) % SIZE;

export class KingdomStore {
	private readonly byOwner = new Map<string, Kingdom>();
	private readonly listeners = new Set<(changed: GeoBox[]) => void>();
	private youKey: string | undefined;
	private on = false;
	private list: Kingdom[] | null = null;

	/** `height` is the world's height (the y clamp of a new treasure's box). */
	constructor(private readonly height: number) {}

	/** False before a welcome and against an old server (no `welcome.kingdoms`): every query is then permissive. */
	get enabled(): boolean {
		return this.on;
	}

	/** From the welcome. `list === undefined` (an old server) disables the store. */
	reset(list: Kingdom[] | undefined, youKey: string | undefined): void {
		const changed = this.boxes();
		this.byOwner.clear();
		this.on = list !== undefined;
		this.youKey = list === undefined ? undefined : youKey;
		for (const k of list ?? []) {
			this.byOwner.set(k.owner, k);
			changed.push(k.box);
		}
		this.changed(changed);
	}

	/** A `kingdom` frame: a new kingdom, or its owner's kingdom moved. */
	upsert(k: Kingdom): void {
		const old = this.byOwner.get(k.owner);
		this.byOwner.set(k.owner, k);
		this.changed(old ? [old.box, k.box] : [k.box]);
	}

	/** A `kingdom-gone` frame. */
	remove(owner: string): void {
		const old = this.byOwner.get(owner);
		if (!old) return;
		this.byOwner.delete(owner);
		this.changed([old.box]);
	}

	/** A disconnect: no kingdoms, disabled until the next welcome. */
	clear(): void {
		const changed = this.boxes();
		this.byOwner.clear();
		this.on = false;
		this.youKey = undefined;
		this.changed(changed);
	}

	all(): readonly Kingdom[] {
		return (this.list ??= [...this.byOwner.values()]);
	}

	/** The kingdom containing the cell, or null. */
	at(x: number, y: number, z: number): Kingdom | null {
		const wx = wrapX(x);
		for (const k of this.byOwner.values()) if (boxContains(k.box, wx, y, z)) return k;
		return null;
	}

	/** True when the cell is in no kingdom, or in the local player's own (always true while disabled). */
	mayEdit(x: number, y: number, z: number): boolean {
		if (!this.on) return true;
		const k = this.at(x, y, z);
		return k === null || this.isMine(k);
	}

	/** The local player's kingdom, matched by `welcome.youKey`. */
	mine(): Kingdom | null {
		return this.youKey === undefined ? null : (this.byOwner.get(this.youKey) ?? null);
	}

	isMine(k: Kingdom): boolean {
		return this.youKey !== undefined && k.owner === this.youKey;
	}

	/** Why the local player cannot place a treasure block on the cell, or null when he can. Touching boxes are fine. */
	treasureRefusal(x: number, y: number, z: number): TreasureRefusal | null {
		if (!this.on) return 'not-multiplayer';
		if (this.mine()) return 'already-own';
		const here = this.at(x, y, z);
		if (here && !this.isMine(here)) return 'foreign';
		const box = kingdomBox(x, y, z, this.height);
		for (const k of this.byOwner.values()) if (!this.isMine(k) && boxOverlaps(box, k.box)) return 'overlap';
		return null;
	}

	/**
	 * Calls `fn` after every change with the boxes that changed (added, moved from, moved to, removed; every box,
	 * old and new, on reset and clear). Returns the unsubscribe.
	 */
	addListener(fn: (changed: GeoBox[]) => void): () => void {
		this.listeners.add(fn);
		return () => {
			this.listeners.delete(fn);
		};
	}

	private boxes(): GeoBox[] {
		return [...this.byOwner.values()].map((k) => k.box);
	}

	private changed(boxes: GeoBox[]): void {
		this.list = null;
		for (const fn of [...this.listeners]) fn(boxes);
	}
}
