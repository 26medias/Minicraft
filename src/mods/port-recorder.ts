/**
 * The recording ports of Mod API v2 (spec B §4): what a mod drew, played and showed, kept in order for tests. The fake host plugs
 * them in as its ports, and the browser host's tests plug the same ones into `HostDeps`, so a case of the shared suite
 * (api-suite.ts) reads the same `rec` on both hosts. Nothing here draws or plays anything.
 *
 * `log` is one ordered list of every call that matters for the cleanup order of a stopping pack (`mobs.clear:<pack>`,
 * `markers.remove:<key>`, `cracks.clear:<prefix>`, `hud.clearRows:<mod>`, `hud.setLine:<mod>:<text>`, ...). A host adds its own
 * entries for the calls it makes itself (the HUD line and bar), and a test adds `rules.onLeave` and the like from its hooks.
 */
import { markerPort, type ApiPort } from './api';
import type { CoreEnv } from './host-core';
import type { Cell, ModMarker, PackDef, Vec3 } from './types';

/** What a mod asked of the mob port, in order (`rec.mobs`). */
export type MobCall =
	| { op: 'spawn'; id: number; pack: string; model: string; x: number; y: number; z: number; yaw: number; tint?: string }
	| { op: 'move'; id: number; x: number; y: number; z: number; yaw: number }
	| { op: 'hurt'; id: number }
	| { op: 'remove'; id: number; how: 'puff' | 'silent' }
	| { op: 'clear'; pack: string };
/** What a mod asked of the effects port (`rec.fx`). `cracks` keys are `mod:<pack>:<key>`; `clearCracks` takes a prefix. */
export type FxCall =
	| { op: 'shot'; pack: string; from: Vec3; to: Vec3; speed: number; look: string; arc?: number }
	| { op: 'puff'; x: number; y: number; z: number; color?: number; n?: number }
	| { op: 'blast'; x: number; y: number; z: number; radius?: number }
	| { op: 'cracks'; key: string; cells: readonly Cell[] | null; stage: number }
	| { op: 'clearCracks'; prefix: string };
/** `to`: the roster id the sound was limited to (Mod API v3); absent: everybody. */
export type SoundCall = { pack: string; name: string; at: Vec3 | null; gain?: number; to?: number };
/** One HUD row as the mod left it: the line and the bar of the row `<mod>:<row>`. */
export type HudRowState = { text: string | null; bar: number | null; color?: string; barColor?: string; big?: boolean };
/** A mob that is alive in the recorder (spawned, not removed, not cleared). */
export type LiveMob = { id: number; pack: string; model: string; x: number; y: number; z: number; yaw: number; hurts: number; tint: string | null };

export type PortRecorderOpts = {
	packs: readonly PackDef[];
	/** Drawn boxes allowed alive in total (the real renderer's cap, ruling B8). `mobs.spawn` gives -1 past it. */
	boxCap: number;
};

export function createPortRecorder(opts: PortRecorderOpts) {
	const rec = {
		mobs: [] as MobCall[],
		fx: [] as FxCall[],
		sounds: [] as SoundCall[],
		/** Live markers by key `<pack>:<key>`. */
		markers: new Map<string, ModMarker>(),
		/** Live HUD rows by key `<mod>:<row>` ('main' too) of player 0 (solo, and the host itself). A row with no text and no bar is removed. */
		hud: new Map<string, HudRowState>(),
		/** The same for the other players of a multiplayer host, by roster id. */
		hudBy: new Map<number, Map<string, HudRowState>>(),
	};
	/** The HUD rows of one player; id 0 is `rec.hud` itself. */
	const hudMap = (playerId: number): Map<string, HudRowState> => {
		if (playerId === 0) return rec.hud;
		let m = rec.hudBy.get(playerId);
		if (m === undefined) rec.hudBy.set(playerId, (m = new Map()));
		return m;
	};
	const liveMobs = new Map<number, LiveMob>();
	const log: string[] = [];
	let nextMob = 0;

	const liveBoxes = (): number => {
		let n = 0;
		for (const m of liveMobs.values()) n += opts.packs.find((p) => p.name === m.pack)?.mobModels.find((d) => d.name === m.model)?.boxes.length ?? 0;
		return n;
	};

	const mobs: NonNullable<ApiPort['mobs']> = {
		spawn: (pack, model, x, y, z, yaw, tint) => {
			const boxes = opts.packs.find((p) => p.name === pack)?.mobModels.find((d) => d.name === model)?.boxes.length ?? 0;
			if (liveBoxes() + boxes > opts.boxCap) return -1;
			const id = nextMob++;
			liveMobs.set(id, { id, pack, model, x, y, z, yaw, hurts: 0, tint: tint ?? null });
			rec.mobs.push({ op: 'spawn', id, pack, model, x, y, z, yaw, ...(tint !== undefined ? { tint } : {}) });
			return id;
		},
		move: (id, x, y, z, yaw) => {
			const m = liveMobs.get(id);
			if (m === undefined) return;
			Object.assign(m, { x, y, z, yaw });
			rec.mobs.push({ op: 'move', id, x, y, z, yaw });
		},
		hurt: (id) => {
			const m = liveMobs.get(id);
			if (m === undefined) return;
			m.hurts++;
			rec.mobs.push({ op: 'hurt', id });
		},
		remove: (id, how) => {
			if (!liveMobs.delete(id)) return;
			rec.mobs.push({ op: 'remove', id, how });
		},
		clear: (pack) => {
			for (const [id, m] of [...liveMobs]) if (m.pack === pack) liveMobs.delete(id);
			rec.mobs.push({ op: 'clear', pack });
			log.push(`mobs.clear:${pack}`);
		},
	};
	const fx: NonNullable<ApiPort['fx']> = {
		shot: (pack, from, to, o) => { rec.fx.push({ op: 'shot', pack, from, to, speed: o.speed, look: o.look, ...(o.arc !== undefined ? { arc: o.arc } : {}) }); },
		puff: (x, y, z, o) => { rec.fx.push({ op: 'puff', x, y, z, ...o }); },
		blast: (x, y, z, radius) => { rec.fx.push({ op: 'blast', x, y, z, ...(radius !== undefined ? { radius } : {}) }); },
		cracks: (key, cells, stage) => { rec.fx.push({ op: 'cracks', key, cells, stage }); },
		clearCracks: (prefix) => {
			rec.fx.push({ op: 'clearCracks', prefix });
			log.push(`cracks.clear:${prefix}`);
		},
	};
	const sound: NonNullable<ApiPort['sound']> = {
		play: (pack, name, at, gain, to) => { rec.sounds.push({ pack, name, at, ...(gain !== undefined ? { gain } : {}), ...(to !== undefined ? { to } : {}) }); },
	};
	const markers = markerPort(rec.markers, (key, m) => { log.push(`${m === null ? 'markers.remove' : 'markers.set'}:${key}`); });

	const hudRow = (playerId: number, mod: string, row: string, change: (r: HudRowState) => HudRowState): void => {
		const key = `${mod}:${row}`;
		const rows = hudMap(playerId);
		const next = change(rows.get(key) ?? { text: null, bar: null });
		const clean: HudRowState = { text: next.text, bar: next.bar };
		if (next.color !== undefined) clean.color = next.color;
		if (next.barColor !== undefined) clean.barColor = next.barColor;
		if (next.big === true) clean.big = true;
		if (clean.text === null && clean.bar === null) rows.delete(key);
		else rows.set(key, clean);
	};
	const dropRows = (rows: Map<string, HudRowState>, m: string): void => {
		for (const k of [...rows.keys()]) if (k.startsWith(`${m}:`)) rows.delete(k);
	};
	/** `CoreEnv.hud.row`, `clearRows` and `clearPlayer` over `rec.hud` and `rec.hudBy`: a row is what the last call said. */
	const hud: Pick<CoreEnv['hud'], 'row' | 'clearRows' | 'clearPlayer'> = {
		row: {
			line: (m, row, text, o, playerId = 0) => hudRow(playerId, m, row, (r) => ({ ...r, text, color: o.color, big: o.big })),
			bar: (m, row, f, o, playerId = 0) => hudRow(playerId, m, row, (r) => ({ ...r, bar: f, barColor: o.color })),
		},
		clearRows: (m) => {
			log.push(`hud.clearRows:${m}`);
			dropRows(rec.hud, m);
			for (const rows of rec.hudBy.values()) dropRows(rows, m);
		},
		clearPlayer: (m, playerId) => {
			log.push(`hud.clearPlayer:${m}:${playerId}`);
			dropRows(hudMap(playerId), m);
		},
	};

	return { rec, liveMobs, log, ports: { mobs, fx, sound }, markers, hud, hudOf: hudMap };
}

export type PortRecorder = ReturnType<typeof createPortRecorder>;
