/**
 * What the host has drawn (spec C section 7.1): the live mobs, map markers, crack groups and, for each player, his HUD rows. It is the
 * memory behind a **baseline**: a player who joins late, switches the siege on, or reloads gets `mc`, `fk`, `hc` and then everything that is
 * alive, so his screen shows the same world as everyone else's.
 *
 * Host mob ids are allocated here, from 0, and never reused (a late frame cannot hit the wrong mob). A pose is kept ROUNDED to 0.01 (the wire
 * rounding), and `move` says whether that rounded pose changed: a frozen mob sends no `mm`.
 *
 * Keys are pack-relative, as on the wire (`treasure.1`, `gate.2`). The decoder adds the pack.
 */
import { round2, type ModEvent } from '../../../src/net/mod-wire';
import type { ModMarker } from '../../../src/mods/types';

type Mob = { id: number; owner: number | null; model: string; x: number; y: number; z: number; yaw: number; tint: string | null };
type HudRow = { text: string | null; color: string | null; big: boolean; bar: number | null; barColor: string | null };
type Cells = Array<[number, number, number]>;

/** The most crack prefixes the baseline remembers to clear (a host never uses more than a few). */
const CRACK_KEYS_KEPT = 256;

export class DrawnState {
	private nextId = 0;
	private readonly mobs = new Map<number, Mob>();
	private readonly markers = new Map<string, ModMarker>();
	private readonly cracks = new Map<string, { cells: Cells; stage: number }>();
	/** Every crack key ever used, live or not: the baseline clears them all on a screen that may still hold an old group. */
	private readonly crackKeys = new Set<string>();
	private readonly hud = new Map<number, Map<string, HudRow>>();

	/** A new mob; its host id. `owner` is the roster id of the player it attacks (null: nobody's, such as a gate beam). */
	spawn(owner: number | null, model: string, x: number, y: number, z: number, yaw: number, tint: string | null): number {
		const id = this.nextId++;
		this.mobs.set(id, { id, owner, model, x: round2(x), y: round2(y), z: round2(z), yaw: round2(yaw), tint });
		return id;
	}

	/** True when the rounded pose changed (send an `mm`). An unchanged pose, an unknown mob and a removed mob give false. */
	move(id: number, x: number, y: number, z: number, yaw: number): boolean {
		const m = this.mobs.get(id);
		if (m === undefined) return false;
		const rx = round2(x), ry = round2(y), rz = round2(z), rw = round2(yaw);
		if (rx === m.x && ry === m.y && rz === m.z && rw === m.yaw) return false;
		m.x = rx; m.y = ry; m.z = rz; m.yaw = rw;
		return true;
	}

	hurt(_id: number): void {
		// A hurt flash is an event and not a state: nothing to remember, and a late player does not need it.
	}

	remove(id: number, _how: 0 | 1): void {
		this.mobs.delete(id);
	}

	/** Takes down every mob. Ids keep counting. */
	clear(): void {
		this.mobs.clear();
	}

	ownerOf(id: number): number | null | undefined {
		return this.mobs.get(id)?.owner;
	}

	liveMobCount(): number {
		return this.mobs.size;
	}

	setMarker(key: string, m: ModMarker | null): void {
		if (m === null) this.markers.delete(key);
		else this.markers.set(key, { x: round2(m.x), z: round2(m.z), label: m.label, color: m.color });
	}

	/** True when the group changed (send an `fc`). The same cells and stage again, and a clear of a group that is not there, give false. */
	setCracks(key: string, cells: ReadonlyArray<{ x: number; y: number; z: number }> | null, stage: number): boolean {
		const had = this.cracks.get(key);
		if (cells === null) {
			if (had === undefined) return false;
			this.cracks.delete(key);
			return true;
		}
		const next = cells.map((c) => [c.x, c.y, c.z] as [number, number, number]);
		if (had !== undefined && had.stage === stage && had.cells.length === next.length && had.cells.every((c, i) => c[0] === next[i][0] && c[1] === next[i][1] && c[2] === next[i][2])) return false;
		this.crackKeys.delete(key);
		this.crackKeys.add(key);                      // most recent last
		if (this.crackKeys.size > CRACK_KEYS_KEPT) this.crackKeys.delete(this.crackKeys.values().next().value as string);
		this.cracks.set(key, { cells: next, stage });
		return true;
	}

	/** Removes the live crack groups whose key starts with `prefix`. */
	clearCracks(prefix: string): void {
		for (const key of [...this.cracks.keys()]) if (key.startsWith(prefix)) this.cracks.delete(key);
	}

	/** One HUD event for one player: `hl`, `hb` or `hc`. A row with no text and no bar is gone. */
	setHud(playerId: number, ev: ModEvent): void {
		if (ev.c === 'hc') { this.hud.delete(playerId); return; }
		if (ev.c !== 'hl' && ev.c !== 'hb') return;
		let rows = this.hud.get(playerId);
		if (rows === undefined) this.hud.set(playerId, (rows = new Map()));
		const row = rows.get(ev.row) ?? { text: null, color: null, big: false, bar: null, barColor: null };
		if (ev.c === 'hl') Object.assign(row, { text: ev.text, color: ev.color, big: ev.big });
		else Object.assign(row, { bar: ev.fraction === null ? null : round2(ev.fraction), barColor: ev.color });
		if (row.text === null && row.bar === null) rows.delete(ev.row);
		else rows.set(ev.row, row);
		if (rows.size === 0) this.hud.delete(playerId);
	}

	/** For the heartbeat: the text of the player's `wave` row, else of his first row with text, else null. */
	hudText(playerId: number): string | null {
		const rows = this.hud.get(playerId);
		if (rows === undefined) return null;
		const wave = rows.get('wave')?.text;
		if (wave !== undefined && wave !== null) return wave;
		for (const r of rows.values()) if (r.text !== null) return r.text;
		return null;
	}

	/** A player left the roster: his HUD rows are forgotten. */
	dropPlayer(playerId: number): void {
		this.hud.delete(playerId);
	}

	/** Mobs, markers, cracks and every HUD row are forgotten (the pack was disposed). */
	forgetAll(): void {
		this.mobs.clear();
		this.markers.clear();
		this.cracks.clear();
		this.crackKeys.clear();
		this.hud.clear();
	}

	/**
	 * `mc`, one `fk` per crack key ever used, `hc`, then every live mob (`ms`), marker (`mk`), crack group (`fc`) and the HUD rows of THIS
	 * player (`hl`, then `hb` when the row has a bar). Another player's rows are never in it.
	 */
	baseline(playerId: number): ModEvent[] {
		const out: ModEvent[] = [{ c: 'mc' }];
		for (const prefix of this.crackKeys) out.push({ c: 'fk', prefix });
		out.push({ c: 'hc' });
		for (const m of this.mobs.values()) out.push({ c: 'ms', id: m.id, model: m.model, x: m.x, y: m.y, z: m.z, yaw: m.yaw, tint: m.tint });
		for (const [key, marker] of this.markers) out.push({ c: 'mk', key, marker: { ...marker } });
		for (const [key, g] of this.cracks) out.push({ c: 'fc', key, cells: g.cells.map((c) => [c[0], c[1], c[2]] as [number, number, number]), stage: g.stage });
		for (const [row, r] of this.hud.get(playerId) ?? []) {
			if (r.text !== null) out.push({ c: 'hl', row, text: r.text, color: r.color, big: r.big });
			if (r.bar !== null) out.push({ c: 'hb', row, fraction: r.bar, color: r.barColor });
		}
		return out;
	}
}
