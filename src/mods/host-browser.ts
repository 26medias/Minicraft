/**
 * The browser mod host (mod system spec §7.4): one per loaded SOLO world, over the real World and GameLoop. The lifecycle
 * (packs on and off, the 100 ms step, the event queue, error isolation) is `HostCore`; this file supplies what is
 * specific to the browser: the ports into World / GameLoop / Player (`HostDeps`), the mods record (`ModsStore`) and the
 * one entry point main.ts calls (`createHostFor`).
 *
 *   const host = createHostFor(deps, save, isMultiplayer);   // null in multiplayer (ruling A2) and when no pack is compiled in
 *   loop.modHost = host;                                      // GameLoop.simulate calls host.step(dt) after liquids and TNT
 *   host.setPackEnabled('siege', true);                       // the Mods panel (S8)
 *   host.notifyCraft(0, recipeId, kind);                      // main.ts, after applyCraft
 *   host.notifyCode(0, text);                                 // main.ts, for a code that no core cheat matched
 *
 * To add a verb to the Mod API, four places change together: HostDeps (here), ModApi (types.ts, built in api.ts), the fake host
 * (host-fake.ts) and a case in the shared suite (api-suite.ts). See docs/mods.md.
 */
import type { World } from '../engine/world/world';
import type { GameLoop } from '../game/loop';
import type { Player } from '../game/player';
import { countOf } from '../game/inventory';
import { createTrackedIndex, type TrackedIndex } from './tracked';
import { feedFromWorld } from './edit-queue';
import { clearDrawn, createModApi, markerPort, worldReads, type ApiPort } from './api';
import { HostCore, type CoreEnv, type WorldBinding } from './host-core';
import { ACTIVE_PACKS, activePackNames } from './registry';
import type { Cell, ModMarker, ModPlayer, PackDef, ZoneInfo } from './types';

export interface ModHost {
	/** `acc += dt*1000; while (acc >= 100 - 1e-6) { acc -= 100; tick }`, at most 5 ticks per call. */
	step(dtSeconds: number): void;
	setPackEnabled(name: string, on: boolean): void;
	notifyCraft(playerId: number, recipeId: string, kind: 'block' | 'pickaxe' | 'research'): void;
	/** A code no core cheat matched (the I screen's search box, Enter). The toast text of the pack that handled it, else undefined. Single player only. */
	notifyCode(playerId: number, text: string): string | undefined;
	dispose(): void;
	/** The names of the packs running now. The F3 overlay shows a mod line only when this is not empty. */
	enabledPacks(): string[];
	/** The map markers the packs on have set (the M map draws them; empty with no pack on). */
	markers(): readonly ModMarker[];
	readonly stats: { lastTickMs: number };
}

export type HostDeps = {
	world: World;
	loop: GameLoop;
	seed: number;
	/** inventory, research, treasure, position: read when a mod asks, never cached. */
	player: Player;
	/** main wires: inventory + syncHotbar + autosave.markDirty. `name` is already the base item. */
	give(name: string, count: number, opts: { hotbar: boolean }): boolean;
	toast(text: string, opts?: { merge?: string }): void;
	/** Drop the merge toasts whose key starts with `<mod>:`. */
	clearToasts(mod: string): void;
	/** The mods' HUD. `row`/`clearRows` are the rows of Mod API v2 (`CoreEnv.hud`); without them only the `main` row shows. */
	hud: CoreEnv['hud'];
	storage: {
		/** `scope`: a player's key (multiplayer, Mod API v3); absent or '' is the world's storage. The solo host never passes one. */
		load(pack: string, scope?: string): Record<string, unknown>;
		save(pack: string, rec: Record<string, unknown>, scope?: string): void;
		/** A pack was switched on or off by the player: keep the world's `enabled` list. */
		setEnabled(pack: string, on: boolean): void;
	};
	markDirty(): void;
	/** Monotonic ms for the host's own clock (tick length, the slow-tick warning). */
	nowMs(): number;
	/** Solo: the stored player name, else 'Player'. */
	playerName: string;
	/**
	 * The solo treasure (S7, spec §8): main.ts fills these from `createSoloTreasure` (game/treasure-grant.ts). `treasure` is the placed
	 * cell or null; `loseTreasure` is GameLoop.loseTreasure plus the block coming back. Absent: the API answers null and false.
	 */
	treasure?(playerId: number): Cell | null;
	loseTreasure?(playerId: number, cells: readonly Cell[], note?: string): boolean;
	/**
	 * Mod API v2 ports (spec B §4), filled by main.ts: closures that read what they draw with at call time (the renderer is built
	 * lazily), so they answer -1 / nothing until it exists. Absent: the same. They are the `ApiPort` members of the same names.
	 */
	mobs?: ApiPort['mobs'];
	fx?: ApiPort['fx'];
	sound?: ApiPort['sound'];
	/** Told of every marker change; the host keeps the markers itself (`ModHost.markers()`), so this is only for an observer. */
	markers?: { set(key: string, marker: ModMarker | null): void };
};

const NO_RESEARCH: ReadonlySet<string> = new Set();

/** The ApiPort over the real World, GameLoop and Player. `markers` is the host's own store (the M map reads it). Solo: it answers only player 0; any other id is nobody. */
function browserPort(deps: HostDeps, markers: ReturnType<typeof markerPort>): ApiPort {
	const { world, loop, player } = deps;
	const me = (): ModPlayer => ({ id: 0, key: deps.playerName, name: deps.playerName, x: world.canonX(player.position[0]), y: player.position[1], z: player.position[2] });
	return {
		...worldReads(world),
		setCell: (x, y, z, id) => loop.setCell(x, y, z, id),
		setCells: (cells) => loop.setCells(cells),
		aim: (playerId) => (playerId === 0 ? loop.aimedCell() : null),
		me,
		players: () => [me()],
		count: (playerId, item) => (playerId === 0 ? countOf(player.inventory, item) : 0),
		research: (playerId) => (playerId === 0 ? player.research : NO_RESEARCH),
		give: (playerId, item, count, hotbar) => playerId === 0 && deps.give(item, count, { hotbar }),
		away: () => false,
		zones: () => NO_ZONES,
		treasure: (playerId) => (playerId === 0 ? deps.treasure?.(playerId) ?? null : null),
		loseTreasure: (playerId, cells, note) => (playerId === 0 ? deps.loseTreasure?.(playerId, cells, note) ?? false : false),
		// Read at call time, so ports that main.ts or a test fills after the host is built still count.
		get mobs() { return deps.mobs; },
		get fx() { return deps.fx; },
		get sound() { return deps.sound; },
		markers,
	};
}

const NO_MARKERS: readonly ModMarker[] = [];
const NO_ZONES: readonly ZoneInfo[] = [];

/** `packs` is the compiled set (default ACTIVE_PACKS); tests pass their own pack to control its rules. */
export function createBrowserHost(deps: HostDeps, activeNames: readonly string[], packs: readonly PackDef[] = ACTIVE_PACKS): HostCore {
	let off: (() => void) | null = null;
	let index: TrackedIndex | null = null;
	const binding: WorldBinding = {
		attach(queue) {
			off = feedFromWorld(deps.world, queue);
			index = createTrackedIndex(deps.world, queue, []);
		},
		detach() {
			off?.();
			index?.dispose();
			off = null;
			index = null;
		},
		setRows: (rows) => index?.setRows(rows),
		tracked: (rows) => index?.tracked(rows) ?? [],
	};
	const markerMap = new Map<string, ModMarker>();
	const markers = markerPort(markerMap, (key, m) => deps.markers?.set(key, m));
	const port = browserPort(deps, markers);
	return new HostCore({
		packs,
		seed: deps.seed,
		nowMs: () => deps.nowMs(),
		markDirty: () => deps.markDirty(),
		store: deps.storage,
		hud: deps.hud,
		toast: (text, opts) => deps.toast(text, opts),
		clearToasts: (mod) => deps.clearToasts(mod),
		clearDrawn: (pack) => clearDrawn(pack, port, markers),
		markers: () => (markerMap.size === 0 ? NO_MARKERS : [...markerMap.values()]),
		beginTick: () => deps.loop.beginModTick(),
		me: port.me,
		world: binding,
		createApi: (ctx) => createModApi(port, ctx),
	}, activeNames);
}

/**
 * The host for a loaded world, or null: never in multiplayer (ruling A2: `activePackNames(save, true)` is []), and none when no
 * pack is compiled in (production today), so a world with no pack carries no host at all.
 */
export function createHostFor(deps: HostDeps, save: { mods?: { enabled: string[] } }, isMultiplayer: boolean, packs: readonly PackDef[] = ACTIVE_PACKS): HostCore | null {
	if (isMultiplayer || packs.length === 0) return null;
	return createBrowserHost(deps, activePackNames(save, false), packs);
}

// ---- the mods record ------------------------------------------------------------------------------------------------

export type ModsState = {
	enabled: string[]; storage: Record<string, Record<string, unknown>>;
	/** Mod API v3, multiplayer hosts only: one record per (pack, player key). Created on the FIRST scoped write, so a solo save never has the key. */
	scopes?: Record<string, Record<string, Record<string, unknown>>>;
};

/**
 * The one live copy of a world's `mods` record (spec §6, §7.4). AutoSave reads it through `getMods`: undefined until the
 * world has EVER had a pack on (so a world with no pack saves byte-identical records), and `{ enabled: [], storage }` after the
 * last pack goes off (so the old value is replaced, not resurrected). The host writes it through HostDeps.storage; a Mods-panel
 * toggle changes only the pack that changed and never re-reads the load-time save.
 */
export class ModsStore {
	private state: ModsState | undefined;

	constructor(initial?: ModsState) {
		this.state = initial === undefined ? undefined : { enabled: [...initial.enabled], storage: structuredClone(initial.storage), ...(initial.scopes === undefined ? {} : { scopes: structuredClone(initial.scopes) }) };
	}

	/** For `getMods`. */
	get(): ModsState | undefined {
		return this.state;
	}

	enabled(): string[] {
		return this.state === undefined ? [] : [...this.state.enabled];
	}

	load(pack: string, scope?: string): Record<string, unknown> {
		if (scope !== undefined && scope !== '') return structuredClone(this.state?.scopes?.[pack]?.[scope] ?? {});
		return structuredClone(this.state?.storage[pack] ?? {});
	}

	save(pack: string, rec: Record<string, unknown>, scope?: string): void {
		const s = this.ensure();
		if (scope === undefined || scope === '') { s.storage[pack] = rec; return; }
		const scopes = (s.scopes ??= {});
		(scopes[pack] ??= {})[scope] = rec;
	}

	setEnabled(pack: string, on: boolean): void {
		const s = this.ensure();
		const has = s.enabled.includes(pack);
		if (on && !has) s.enabled.push(pack);
		else if (!on && has) s.enabled = s.enabled.filter((n) => n !== pack);
	}

	/** The HostDeps.storage object. */
	get io(): HostDeps['storage'] {
		return { load: (p, scope) => this.load(p, scope), save: (p, r, scope) => this.save(p, r, scope), setEnabled: (p, on) => this.setEnabled(p, on) };
	}

	private ensure(): ModsState {
		return (this.state ??= { enabled: [], storage: {} });
	}
}
