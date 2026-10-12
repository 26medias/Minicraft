/**
 * The director of the Treasure Siege (spec B section 6, rulings B4, B6, B9, B11, B12, B13, B14): when a wave comes, how big it is,
 * where its gates stand, and when it is won or lost. It owns the state machine; the mob AI (`mobs-ai.ts`) moves the mobs, mines the
 * treasure and lets it fall.
 *
 * States: `off` (no treasure placed, or no defence ever crafted), `armed` (the first countdown), `idle` (the countdown after a wave),
 * `warn` (horn, gates, the warning), `active` (mobs march), then `won` / `lost` (they last one tick and leave only a line in
 * `state().history`). The treasure is read EVERY tick in every state but `off`; `off` is polled once a second.
 *
 * Time. Rules have no clock (B13): `dt` is the step of `api.now()`. Countdowns are deadlines on mod time. The spawn schedule runs on
 * the RUN clock, which stands still while the wave is held (the player is farther than `nearDistance` from the treasure; it resumes
 * within `resumeDistance`). The search for gate sites spends expansions only (the composer calls `nav.step(pool)` once per tick).
 *
 * Persistence (B12): storage key `director` = `{ v: 1, state, wave, sessions, flags }`, written at transitions ONLY, plus the one
 * `sessions` write at load. `wave` is the number of waves FINISHED (won or lost); the wave being played is `wave + 1`. `flags` =
 * `{ won, crafted, defenceToast, blastWarned }` (`blastWarned`: the first won wave said that a big wave can break blocks). A malformed record reads as the defaults. B6: on load `armed` is kept (its countdown starts again)
 * and every other state but `off` becomes `idle`, with the first countdown halved (`idleAfterLoadFactor`). Mobs are never saved.
 *
 * Seeds: `hash(first api.random() draw, sessions, wave number)`, so a wave differs per world and per session.
 *
 * Multiplayer (spec C section 9): a director serves ONE owner (`Owner`, solo: id 0). It reads his treasure, research, position and `away`
 * flag, writes his HUD rows and toasts, keeps his record in his own storage scope, and sees only his mobs (`MobView`). The world caps are
 * shared through `Caps` (waves at once, gates), the 20-mob cap reads the world total. A gate site is never inside another owner's
 * kingdom (grown by 8 blocks). `away` and the distance rule hold a wave (countdowns stop, spawning stops, the attack stands still, the mobs
 * freeze); after `awayReleaseMs` held, the wave ends with no loss (`idle`, `wave` does not rise, the record stays, the caps are free). The
 * director never steps the navigator: the composer does, once a tick. Solo keeps every key and every number of spec B.
 */
import type { BlockEdit, Cell, CraftKind, ModApi, ModPlayer } from '../../../src/mods/types';
import { DEFENCE_BLOCKS, defenceDefs } from '../defences';
import { mobDefs, type MobDef } from '../mobs';
import { GATE } from '../models';
import { SOUND } from '../sounds';
import type { DirectorTuning, Tuning } from '../tuning';
import { FREE, type Cells } from './cells';
import { Caps } from './caps';
import type { MobView } from './mob-book';
import type { MobAi } from './mobs-ai';
import type { Navigator } from './nav';
import { gateMarkerKey, gateSearchKey, inBox, SOLO_OWNER, treasureMarkerKey, type Owner } from './owner';
import { GOLD, Rows, WHITE } from './rows';
import { playOwnerOnly } from './sound-policy';

export type DirectorState = 'off' | 'armed' | 'idle' | 'warn' | 'active' | 'won' | 'lost';
export type Flags = { won: number; crafted: boolean; defenceToast: boolean; blastWarned: boolean };
export type DirectorRecord = { v: 1; state: DirectorState; wave: number; sessions: number; flags: Flags };

export const STORAGE_KEY = 'director';
export const WARN_TEXT = 'A wave is coming!';
export const WAITING_TEXT = 'A wave is waiting at your treasure.';
export const WON_TEXT = 'You beat the wave! Well done.';
/** The row of a director whose wave must wait because `wavesMax` waves already run. */
export const OTHER_WAVES_TEXT = 'Other waves go first. Yours is next.';
/** Said once, in the toast of the first won wave: LATER (from wave `blastBreaksFromWave`) a big wave breaks blocks near the treasure (ruling B9). */
export const BLAST_WARNING_TEXT = 'Big waves can break blocks near your treasure.';
/** The first-defence toast names the block that was crafted ("turret" was wrong for a Pebble Shooter or a Pop Mine). */
export const firstDefenceText = (label: string): string => `Waves are coming! Put your ${label} next to your treasure.`;
/** The test codes for parents (`code`): what the toast says. All are read by a child, so they are short. */
export const CODE_BUSY_TEXT = 'A wave is already coming!';
export const CODE_NO_TREASURE_TEXT = 'Put your treasure down first.';
export const CODE_NO_DEFENCE_TEXT = 'Make a defence first.';
export const CODE_NO_RESEARCH_TEXT = 'Learn Shooters first.';
export const CODE_FAR_TEXT = 'Go to your treasure first.';
export const codeStartText = (word: string): string => `A ${word} wave is coming!`;
/** The codes by their folded key (lower-case a-z and 0-9). `size` reads the wave size from the tuning; undefined is the size the formula gives. */
const WAVE_CODES: Readonly<Record<string, { size: (d: DirectorTuning) => number | undefined; word: string }>> = {
	smallwave: { size: (d) => d.codeSmall, word: 'small' },
	mediumwave: { size: (d) => d.codeMedium, word: 'medium' },
	bigwave: { size: (d) => d.codeBig, word: 'big' },
	wavenow: { size: () => undefined, word: 'new' },
};
/** The folded keys of the test codes: `PackDef.codes` of the siege (the browser sends a multiplayer code only when it is one of these). */
export const WAVE_CODE_KEYS: readonly string[] = Object.keys(WAVE_CODES);
export const GATE_COLOR = '#a050f0', TREASURE_COLOR = '#ffd24a';

const STATES: readonly DirectorState[] = ['off', 'armed', 'idle', 'warn', 'active', 'won', 'lost'];
/** The recipe ids of the defences: crafting one arms the siege. */
const DEFENCE_RECIPES: ReadonlySet<string> = new Set(DEFENCE_BLOCKS.map((b) => `siege_${b}`));
/** Two gates stand at least this far apart. */
const GATE_SEPARATION = 12;
/** A gate site keeps this far from another owner's kingdom box (spec C C30). */
const ZONE_MARGIN = 8;
/** A failed storage write is tried again this often. */
const RETRY_MS = 1_000;
const HISTORY_MAX = 64;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
const sameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

/** A malformed or unknown record reads as the defaults (ruling B12). */
export function parseRecord(raw: unknown): DirectorRecord {
	const out: DirectorRecord = { v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false, blastWarned: false } };
	if (!isObj(raw) || raw.v !== 1) return out;
	if (typeof raw.state === 'string' && STATES.includes(raw.state as DirectorState)) out.state = raw.state as DirectorState;
	out.wave = count(raw.wave);
	out.sessions = count(raw.sessions);
	if (isObj(raw.flags)) {
		out.flags.won = count(raw.flags.won);
		out.flags.crafted = raw.flags.crafted === true;
		out.flags.defenceToast = raw.flags.defenceToast === true;
		out.flags.blastWarned = raw.flags.blastWarned === true;
	}
	return out;
}

function hash3(a: number, b: number, c: number): number {
	let h = 0x811c9dc5;
	for (const v of [a, b, c]) {
		h ^= v >>> 0;
		h = Math.imul(h, 0x01000193);
		h ^= h >>> 15;
		h = Math.imul(h, 0x2c1b3c6d);
	}
	return h >>> 0;
}

function mulberry(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Warn = {
	wave: number;
	size: number;
	kinds: MobDef[];
	gateCount: number;
	startT: number;
	endT: number;
	total: number;
	rng: () => number;
	/** Gate sites found, by gate number. */
	found: (Cell | null)[];
	/** The site whose path search runs under key `gate:<n>`. */
	trying: (Cell | null)[];
	budget: number;
};
type Run = { wave: number; size: number; kinds: MobDef[]; spawned: number; startR: number; nextAt: number; held: boolean; gates: Cell[] };

export type DirectorSnapshot = {
	state: DirectorState;
	/** Waves finished (won or lost). The wave being played is `completed + 1`. */
	completed: number;
	/** The number of the wave in `warn` / `active`; `completed + 1` otherwise. */
	wave: number;
	sessions: number;
	flags: Flags;
	/** Gate sites of the wave in `warn` / `active`. */
	gates: Cell[];
	size: number;
	spawned: number;
	live: number;
	held: boolean;
	/** Gate-site tries made in the wave in `warn`. */
	tries: number;
	/** Ms of mod time until the countdown ends (armed, idle, warn); null when none runs. */
	countdownMs: number | null;
	/** The seed of wave number `wave`. */
	seed: number;
	/** Every state entered, in order (including the one-tick `won` and `lost`). The last 64. */
	history: DirectorState[];
};

/** What a director needs beyond spec B for a multiplayer world. Every field is optional: no options is the solo player. */
export type DirectorOpts = {
	/** The player this director serves (default: the solo player, id 0, with the keys of spec B). */
	owner?: Owner;
	/** Where the `director` record lives (default `api.storage`; multiplayer: his own scope, `api.playerStorage(id)`). */
	storage?: ModApi['storage'];
	/** The caps shared by every director of the world (default: a private set, which never limits one director). */
	caps?: Caps;
	/** Replaces the first `api.random()` draw as the base of the wave seeds (multiplayer: a seed that hashes the player key). */
	seed?: number;
};

export class Director {
	private readonly owner: Owner;
	private readonly store: ModApi['storage'];
	private readonly caps: Caps;
	/** The owner's roster record, read at the start of each tick (position, `away`, colour). */
	private player: ModPlayer | undefined;
	/** Ms of mod time the wave has been held (or away, or waiting for the player to come near at the end of its warning). */
	private holdMs = 0;
	private t = 0;
	/** The step of mod time of the tick being run. */
	private dt = 0;
	private last: number;
	/** The run clock: mod time that did not pass while the wave was held. */
	private r = 0;
	private state: DirectorState = 'off';
	private completed: number;
	private readonly sessions: number;
	private readonly flags: Flags;
	private readonly seed0: number;
	private readonly cdRng: () => number;
	private deadline = 0;
	private afterLoad = false;
	private tcell: Cell | null = null;
	/** A world that loads in armed or idle takes its treasure cell at the first tick (the host may place it after the rules start). */
	private needCell = false;
	private warn: Warn | null = null;
	private run: Run | null = null;
	private gateIds: number[] = [];
	private tries = 0;
	private pollAt = 0;
	private lastWritten = '';
	private retryAt: number | null = null;
	private down = false;
	private readonly history: DirectorState[] = [];
	private readonly rows: Rows;
	private readonly markers = new Map<string, string>();

	constructor(
		private readonly api: ModApi,
		private readonly tuning: Tuning,
		private readonly book: MobView,
		private readonly nav: Navigator,
		private readonly ai: MobAi,
		private readonly cells: Cells,
		opts: DirectorOpts = {},
	) {
		this.owner = opts.owner ?? SOLO_OWNER;
		this.store = opts.storage ?? api.storage;
		this.caps = opts.caps ?? new Caps({ wavesMax: tuning.director.wavesMax, gateMax: tuning.director.gateMax });
		this.rows = new Rows(api, this.owner.id);
		this.last = api.now();
		this.t = this.last;
		const rec = parseRecord(this.store.get(STORAGE_KEY));
		this.completed = rec.wave;
		this.sessions = rec.sessions + 1;
		this.flags = rec.flags;
		this.seed0 = opts.seed ?? (Math.floor(api.random() * 4294967296) >>> 0);
		this.cdRng = mulberry(hash3(this.seed0, this.sessions, 0x5eed));
		// B6: a reload keeps `armed` and `off`; everything else (a wave in progress, `idle`) comes back as `idle`, with a halved countdown.
		if (rec.state === 'armed') this.startArmed();
		else if (rec.state !== 'off') {
			this.afterLoad = true;
			this.startIdle();
		}
		this.needCell = this.state !== 'off';
		this.history.push(this.state);
		this.persist(); // the one `sessions` write of the load
	}

	/** The owner's colour (multiplayer: the palette colour the host set), or undefined (solo). */
	private color(): string | undefined {
		return this.player?.color;
	}

	// ---- reads for the composer and the tests ----

	snapshot(): DirectorSnapshot {
		const inWave = this.state === 'warn' || this.state === 'active';
		const wave = inWave ? (this.warn?.wave ?? this.run?.wave ?? this.completed + 1) : this.completed + 1;
		return {
			state: this.state,
			completed: this.completed,
			wave,
			sessions: this.sessions,
			flags: { ...this.flags },
			gates: this.run !== null ? [...this.run.gates] : this.warn !== null ? this.warn.found.filter((c): c is Cell => c !== null) : [],
			size: this.run?.size ?? this.warn?.size ?? 0,
			spawned: this.run?.spawned ?? 0,
			live: this.book.count(),
			held: this.run?.held ?? false,
			tries: this.tries,
			countdownMs: this.state === 'armed' || this.state === 'idle' || this.state === 'warn' ? Math.max(0, this.deadline - this.t) : null,
			seed: this.waveSeed(wave),
			history: [...this.history],
		};
	}

	/** The seed of wave number `wave` in this session of this world. */
	waveSeed(wave: number): number {
		return hash3(this.seed0, this.sessions, wave);
	}

	// ---- hooks ----

	onCraft(e: { playerId: number; recipeId: string; kind: CraftKind }): void {
		if (this.down || e.kind !== 'block' || !DEFENCE_RECIPES.has(e.recipeId)) return;
		let changed = false;
		if (!this.flags.crafted) {
			this.flags.crafted = true;
			changed = true;
		}
		if (!this.flags.defenceToast) {
			this.flags.defenceToast = true;
			const block = e.recipeId.slice('siege_'.length);
			this.api.toast(this.owner.id, firstDefenceText(defenceDefs(this.tuning).find((d) => d.block === block)?.label ?? 'defence'));
			changed = true;
		}
		if (changed) this.persist();
	}

	/**
	 * The craft mark (multiplayer): the page puts the id of a defence recipe in the player's research list when he crafts it (`MpModLink.sendCraft`).
	 * `onCraft` hears the craft only while the host is up and has him on its roster; the mark is the same fact in state that survives. A mark
	 * found here counts as the craft that was missed: same flags, same toast, same write. Solo never has a mark.
	 */
	private adoptMark(): void {
		for (const recipeId of DEFENCE_RECIPES) {
			if (!this.api.hasResearch(this.owner.id, recipeId)) continue;
			this.onCraft({ playerId: this.owner.id, recipeId, kind: 'block' });
			return;
		}
	}

	onBlockEdit(e: BlockEdit): void {
		if (!this.down) this.ai.onBlockEdit(e);
	}

	/** Writes the director record again if a write failed (the 64 KiB cap). Nothing else is pending. */
	flush(): void {
		if (this.retryAt !== null) this.persist();
	}

	/**
	 * The pack goes off or the world is left: take everything down. Safe to call twice (the first call decides).
	 * `keepState` (a world exit): the saved state stays as it is, so the next load applies the B6 reload rule (idle, halved countdown).
	 * Otherwise (a pack switch-off, a crash): state -> off.
	 */
	shutdown(keepState = false): void {
		if (this.down) return;
		this.flush();
		this.abortWave('silent');
		this.setMarker(treasureMarkerKey(this.owner.tag), null);
		for (let i = 0; i < this.tuning.director.gateMax; i++) this.setMarker(gateMarkerKey(this.owner.tag, i), null);
		this.down = true;
		if (keepState) return; // `flush` above already wrote the last failed write; `persist` ran at every transition
		if (this.state !== 'off') {
			this.state = 'off';
			this.history.push('off');
			this.persist();
		}
	}

	// ---- the tick ----

	tick(): void {
		if (this.down) return;
		const now = this.api.now();
		const dt = (this.dt = Math.max(0, now - this.last));
		this.last = now;
		this.t = now;
		this.player = this.api.players().find((q) => q.id === this.owner.id);
		if (this.retryAt !== null && this.t >= this.retryAt) this.persist();
		if (this.state === 'off') {
			this.poll();
			return;
		}
		// "Treasure gone" is read every tick in every state but `off`.
		const tr = this.api.treasure(this.owner.id);
		if (this.needCell) {
			this.tcell = tr;
			this.needCell = false;
		}
		this.syncTreasure(tr);
		if (tr === null || this.tcell === null || !sameCell(tr, this.tcell)) {
			this.treasureGone();
			return;
		}
		const away = this.player?.away === true;
		switch (this.state) {
			case 'armed':
			case 'idle':
				// Away: the countdown stands still (its deadline moves on as time passes).
				if (away) this.deadline += dt;
				else if (this.t >= this.deadline) this.tryWarn();
				break;
			case 'warn':
				if (away) this.pauseWarn(dt);
				else this.tickWarn();
				break;
			case 'active':
				this.tickActive(dt);
				break;
			default:
				break;
		}
	}

	/**
	 * A test code for parents (docs/siege.md): a wave starts NOW, with the warning of `codeWarnMs` instead of the countdown. `key` is the typed
	 * text folded by the host. Returns the toast, or undefined for a key that is no wave code. Nothing is written unless the wave starts, and the
	 * record it leaves is the one of a normal wave (same keys), so the schedule goes on as usual: the countdown after the wave is a normal `idle`.
	 */
	code(key: string): string | undefined {
		const c = WAVE_CODES[key];
		if (c === undefined || this.down) return undefined;
		if (this.state === 'warn' || this.state === 'active') return CODE_BUSY_TEXT;
		const tr = this.api.treasure(this.owner.id);
		if (tr === null) return CODE_NO_TREASURE_TEXT;
		if (this.state === 'off' && !this.flags.crafted) return CODE_NO_DEFENCE_TEXT; // `off` with a defence made and a treasure down is the second before `poll` arms it
		const L = this.api.researchLevel(this.owner.id);
		if (L < 1) return CODE_NO_RESEARCH_TEXT;
		this.player = this.api.players().find((q) => q.id === this.owner.id); // read again: a code may come between two ticks
		if (this.state === 'off' || this.tcell === null) {
			this.tcell = tr; // not read by `tick` yet; in any other state `tick` still checks that the treasure has not moved
			this.needCell = false;
		}
		if (this.distance() > this.tuning.director.nearDistance) return CODE_FAR_TEXT;
		if (!this.caps.canStart(this.owner.id)) return OTHER_WAVES_TEXT;
		this.beginWarn(L, { size: c.size(this.tuning.director) });
		return codeStartText(c.word);
	}

	// ---- off -> armed ----

	private poll(): void {
		if (this.t < this.pollAt) return;
		this.pollAt = this.t + this.tuning.director.pollMs;
		if (!this.flags.crafted) this.adoptMark();
		const tr = this.api.treasure(this.owner.id);
		this.syncTreasure(tr);
		if (tr !== null && this.flags.crafted) {
			this.tcell = tr;
			this.startArmed();
			this.enter('armed');
		}
	}

	private range(p: readonly [number, number]): number {
		return p[0] + this.cdRng() * (p[1] - p[0]);
	}

	private startArmed(): void {
		this.state = 'armed';
		this.deadline = this.t + this.range(this.tuning.director.armedMs);
	}

	private startIdle(): void {
		const d = this.tuning.director;
		this.state = 'idle';
		this.deadline = this.t + this.range(d.idleMs) * (this.afterLoad ? d.idleAfterLoadFactor : 1);
		this.afterLoad = false;
	}

	private enter(state: DirectorState): void {
		this.state = state;
		this.history.push(state);
		if (this.history.length > HISTORY_MAX) this.history.shift();
		this.persist();
	}

	// ---- the countdown ends: warn ----

	/** Horizontal distance (x by `api.dx`) from the player to the treasure. */
	private distance(): number {
		const p = this.player;
		const T = this.tcell;
		if (p === undefined || T === null) return Infinity;
		return Math.hypot(this.api.dx(T.x + 0.5, p.x), p.z - (T.z + 0.5));
	}

	private tryWarn(): void {
		const L = this.api.researchLevel(this.owner.id);
		if (L < 1) return; // level 0: nothing starts
		if (this.distance() > this.tuning.director.nearDistance) {
			this.rows.line('wave', WAITING_TEXT, { color: WHITE });
			return;
		}
		if (!this.caps.canStart(this.owner.id)) {
			this.rows.line('wave', OTHER_WAVES_TEXT, { color: WHITE }); // the world runs `wavesMax` waves: this one is next
			return;
		}
		this.beginWarn(L);
	}

	/** `force`: a test code (`code`). Its warning is `codeWarnMs`; its `size` (if any) replaces the formula and is not cut at `liveMax` (the cap on live mobs holds the spawns back instead). */
	private beginWarn(L: number, force?: { size?: number }): void {
		const d = this.tuning.director;
		const wave = this.completed + 1;
		const rng = mulberry(this.waveSeed(wave));
		const size = force?.size ?? Math.min(d.liveMax, d.sizeBase + d.sizePerLevel * L + Math.floor((wave - 1) / d.sizeWaveStep));
		const defs = mobDefs(this.tuning).filter((m) => m.fromLevel <= L);
		const total = defs.reduce((s, m) => s + m.weight, 0);
		const kinds: MobDef[] = [];
		for (let i = 0; i < size; i++) {
			let x = rng() * total;
			let pick = defs[defs.length - 1];
			for (const m of defs) {
				x -= m.weight;
				if (x < 0) {
					pick = m;
					break;
				}
			}
			kinds.push(pick);
		}
		const gateCount = Math.min(d.gateMax, L >= d.gatesHighFromLevel ? d.gatesHigh : d.gatesLow, this.caps.gatesFree(this.owner.id));
		this.caps.start(this.owner.id);
		this.caps.setGates(this.owner.id, gateCount);
		this.holdMs = 0;
		const warnMs = force !== undefined ? d.codeWarnMs : wave >= d.warnLateFromWave ? d.warnLateMs : d.warnMs;
		this.warn = {
			wave, size, kinds, gateCount, startT: this.t, endT: this.t + warnMs, total: warnMs, rng,
			found: Array<Cell | null>(gateCount).fill(null), trying: Array<Cell | null>(gateCount).fill(null), budget: 1,
		};
		this.tries = 0;
		this.deadline = this.warn.endT;
		playOwnerOnly(this.api, this.owner.id, SOUND.horn);
		this.rows.line('wave', WARN_TEXT, { big: true, color: GOLD });
		this.enter('warn');
	}

	private tickWarn(): void {
		const w = this.warn!, d = this.tuning.director;
		this.collectGates(w);
		this.searchGates(w);
		const found = w.found.filter((c) => c !== null).length;
		const searching = this.t - w.startT < d.gateFallbackMs;
		if (found === 0 && !searching) {
			// No gate for gateFallbackMs: the wave is dropped, quietly. A fresh countdown.
			this.abortWave('silent');
			this.startIdle();
			this.enter('idle');
			return;
		}
		if (this.t - w.startT < d.bigTextMs) {
			this.rows.line('wave', WARN_TEXT, { big: true, color: GOLD });
		} else {
			this.rows.line('wave', WARN_TEXT, { color: WHITE });
			this.rows.bar('wave', Math.max(0, w.endT - this.t) / w.total, GOLD);
		}
		if (this.t < w.endT) return;
		if (found === 0 || (found < w.gateCount && searching)) return; // the gates are not up yet
		if (this.distance() > d.nearDistance) {
			this.rows.line('wave', WAITING_TEXT, { color: WHITE });
			this.rows.bar('wave', null);
			this.holdFor(true);
			return;
		}
		this.holdMs = 0;
		this.beginActive(w);
	}

	/** Away in the warning: the countdown, the gate search and the big text stand still, and the hold clock runs. */
	private pauseWarn(dt: number): void {
		const w = this.warn!;
		w.startT += dt;
		w.endT += dt;
		this.deadline += dt;
		this.holdFor(true);
	}

	/**
	 * The hold clock: it runs while the wave is held (away, farther than the hold distance, or waiting at the end of its warning) and starts
	 * again at 0 when it is not. After `awayReleaseMs` the wave ends with no loss (multiplayer only; solo holds for ever). True when it did.
	 */
	private holdFor(held: boolean): boolean {
		// Only a multiplayer world needs it: a held wave there would hold its share of the caps for ever. Solo keeps the hold of spec B (ruling B4).
		if (!held || this.owner.id === 0) {
			this.holdMs = 0;
			return false;
		}
		this.holdMs += this.dt;
		if (this.holdMs < this.tuning.director.awayReleaseMs) return false;
		this.release();
		return true;
	}

	/** Spec C C31: the wave ends, nothing is lost. Its mobs puff, `wave` does not rise, the state is `idle` with a fresh countdown, and the record stays. */
	private release(): void {
		this.abortWave('puff');
		this.startIdle();
		this.enter('idle');
	}

	// ---- gates ----

	private collectGates(w: Warn): void {
		for (let i = 0; i < w.gateCount; i++) {
			const site = w.trying[i];
			if (site === null) continue;
			const res = this.nav.result(gateSearchKey(this.owner.tag, i));
			if (res === undefined) continue;
			this.nav.invalidate(gateSearchKey(this.owner.tag, i));
			w.trying[i] = null;
			const end = res.path[res.path.length - 1];
			const T = this.tcell!;
			const near = res.reached || (end !== undefined && Math.hypot(this.api.dx(end.x, T.x), end.y - T.y, end.z - T.z) <= this.tuning.director.gateBestNodeRadius);
			if (near) {
				w.found[i] = site;
				this.makeGate(i, site);
			}
		}
	}

	/** Up to `gateTriesPerSec` tries a second (a try is a candidate site, cheap checks first, then a path search under key `gate:<n>`). */
	private searchGates(w: Warn): void {
		const d = this.tuning.director;
		if (this.t - w.startT >= d.gateFallbackMs) return;
		w.budget = Math.min(d.gateTriesPerSec, w.budget + (d.gateTriesPerSec * this.dt) / 1000);
		for (let i = 0; i < w.gateCount; i++) {
			if (w.found[i] !== null || w.trying[i] !== null) continue;
			while (w.budget >= 1) {
				w.budget--;
				this.tries++;
				const site = this.pickSite(w);
				if (site === null) continue;
				const T = this.tcell!, cells = this.cells;
				this.nav.request(gateSearchKey(this.owner.tag, i), 'walker', site, (c) => cells.near(c.x, c.y, c.z, 2, T), { x: T.x, y: T.y, z: T.z }, 2);
				w.trying[i] = site;
				break;
			}
		}
	}

	/** A seeded candidate 35 to 50 blocks from the treasure that is loaded, standable on solid non-leaf ground and apart from the other gates; else null. */
	private pickSite(w: Warn): Cell | null {
		const d = this.tuning.director, T = this.tcell!, api = this.api;
		const ang = w.rng() * Math.PI * 2, dist = d.gateDistance[0] + w.rng() * (d.gateDistance[1] - d.gateDistance[0]);
		const x = api.canonX(Math.floor(T.x + 0.5 + Math.cos(ang) * dist)), z = Math.floor(T.z + 0.5 + Math.sin(ang) * dist);
		const real = Math.hypot(api.dx(T.x, x), z - T.z);
		if (real < d.gateDistance[0] || real > d.gateDistance[1]) return null;
		if (!api.isLoaded(x, z)) return null;
		const top = api.surfaceY(x, z);
		if (top < 0) return null;
		const y = top + 1;
		// Never inside another player's kingdom, or within ZONE_MARGIN blocks of it (spec C C30). Solo has no zones.
		for (const zone of api.zones()) if (zone.ownerKey !== this.owner.key && inBox(zone.box, x, y, z, ZONE_MARGIN)) return null;
		if (this.cells.stand(x, y, z, 2, false) !== 'ok' || this.cells.cls(x, y, z) !== FREE) return null; // standable, dry feet
		if (api.blockInfo(api.block(x, top, z)).name.includes('leaves')) return null;
		for (const g of w.found) if (g !== null && Math.hypot(api.dx(g.x, x), z - g.z) < GATE_SEPARATION) return null;
		for (const g of w.trying) if (g !== null && Math.hypot(api.dx(g.x, x), z - g.z) < GATE_SEPARATION) return null;
		return { x, y, z };
	}

	private makeGate(i: number, site: Cell): void {
		const tint = this.color();
		const id = this.api.mobs.spawn(GATE, site.x + 0.5, site.y, site.z + 0.5, tint === undefined ? undefined : { tint });
		if (id >= 0) this.gateIds.push(id);
		this.setMarker(gateMarkerKey(this.owner.tag, i), { x: site.x + 0.5, z: site.z + 0.5, label: 'Gate', color: tint ?? GATE_COLOR });
	}

	// ---- active ----

	private beginActive(w: Warn): void {
		const gates = w.found.filter((c): c is Cell => c !== null);
		this.ai.setTreasure(this.tcell!);
		this.run = { wave: w.wave, size: w.size, kinds: w.kinds, spawned: 0, startR: this.r, nextAt: this.r, held: false, gates };
		this.warn = null;
		this.rows.bar('wave', null);
		this.enter('active');
	}

	private tickActive(dt: number): void {
		const run = this.run!, d = this.tuning.director;
		const T = this.tcell!;
		// Held while he is farther than `nearDistance` (resumes within `resumeDistance`), or while the treasure's cell is not loaded.
		const dist = this.distance(), unknown = this.api.block(T.x, T.y, T.z) < 0;
		if (this.player?.away === true) run.held = true; // away holds the wave whatever the distance (spec C C31)
		else if (!run.held) run.held = dist > d.nearDistance || unknown;
		else if (dist <= d.resumeDistance && !unknown) run.held = false;
		if (run.held) {
			this.rows.line('wave', WAITING_TEXT, { color: WHITE });
			this.rows.bar('wave', null);
			this.holdFor(true);
			return;
		}
		this.holdMs = 0;
		this.r += dt;
		this.spawnDue(run);
		const out = this.ai.tick(dt, { wave: run.wave, won: this.flags.won, treasure: T });
		if (out === 'fell') {
			this.lost();
			return;
		}
		if (out === 'failed') {
			this.treasureGone();
			return;
		}
		if (run.spawned >= run.size && this.book.count() === 0) {
			this.won();
			return;
		}
		this.rows.line('wave', `Wave ${run.wave}: ${run.size - run.spawned + this.book.count()} left`, { color: WHITE });
	}

	/** One mob per `spawnWindowMs / size`. A refused spawn (-1) is asked again after `respawnRetryMs` and is not counted live. */
	private spawnDue(run: Run): void {
		const d = this.tuning.director;
		if (run.spawned >= run.size || this.r < run.nextAt || this.book.worldCount() >= d.liveMax) return;
		const def = run.kinds[run.spawned];
		const gateIdx = run.spawned % run.gates.length;
		if (!this.ai.spawn(def, gateIdx, run.gates[gateIdx], run.wave)) {
			run.nextAt = this.r + d.respawnRetryMs;
			return;
		}
		run.spawned++;
		run.nextAt = run.startR + run.spawned * (d.spawnWindowMs / run.size);
	}

	private won(): void {
		this.flags.won++;
		this.completed++;
		this.history.push('won');
		this.abortWave('silent');
		playOwnerOnly(this.api, this.owner.id, SOUND.fanfare);
		// The first win also tells what a big wave can do from now on (once per world; only where the blast needs a win, and only where
		// a fall can break something: multiplayer has `mp.blastRadius` 0 by default, and the words would be false there).
		const radius = this.owner.id !== 0 ? this.tuning.mp.blastRadius : this.tuning.director.blastRadius;
		const warn = !this.flags.blastWarned && this.tuning.director.blastNeedsWin && radius > 0;
		if (warn) this.flags.blastWarned = true;
		this.api.toast(this.owner.id, warn ? `${WON_TEXT} ${BLAST_WARNING_TEXT}` : WON_TEXT);
		this.startIdle();
		this.enter('idle');
	}

	private lost(): void {
		this.completed++;
		this.history.push('lost');
		this.abortWave('silent'); // the AI already puffed the mobs
		this.syncTreasure(null);
		this.tcell = null;
		this.state = 'off';
		this.enter('off');
	}

	/** The treasure was mined back or moved (any state but `off`): a wave ends in puffs, gates and rows go, the state is `off`. */
	private treasureGone(): void {
		this.abortWave('puff');
		this.tcell = null;
		this.enter('off');
	}

	/** Takes down a wave: mobs (`how`), gate models, gate markers, cracks and the HUD rows. */
	private abortWave(how: 'puff' | 'silent'): void {
		this.ai.endWave(how);
		this.ai.clearDrawn();
		for (const id of this.gateIds) this.api.mobs.remove(id, 'silent');
		this.gateIds = [];
		for (let i = 0; i < this.tuning.director.gateMax; i++) this.setMarker(gateMarkerKey(this.owner.tag, i), null);
		this.warn?.trying.forEach((g, i) => { if (g !== null) this.nav.invalidate(gateSearchKey(this.owner.tag, i)); });
		this.warn = null;
		this.run = null;
		this.holdMs = 0;
		this.caps.end(this.owner.id);
		this.rows.force('wave');
		this.rows.force('attack');
	}

	// ---- markers, storage ----

	private syncTreasure(tr: Cell | null): void {
		this.setMarker(treasureMarkerKey(this.owner.tag), tr === null ? null : { x: tr.x + 0.5, z: tr.z + 0.5, label: 'Treasure', color: this.color() ?? TREASURE_COLOR });
	}

	private setMarker(key: string, m: { x: number; z: number; label: string; color: string } | null): void {
		const sig = m === null ? '' : `${m.x}|${m.z}|${m.label}|${m.color}`;
		if ((this.markers.get(key) ?? '') === sig) return;
		if (sig === '') this.markers.delete(key);
		else this.markers.set(key, sig);
		this.api.markers.set(key, m);
	}

	private persist(): void {
		const state: DirectorState = this.state === 'won' || this.state === 'lost' ? 'idle' : this.state;
		const rec: DirectorRecord = { v: 1, state, wave: this.completed, sessions: this.sessions, flags: { ...this.flags } };
		const text = JSON.stringify(rec);
		if (text === this.lastWritten && this.retryAt === null) return;
		if (this.store.set(STORAGE_KEY, rec)) {
			this.lastWritten = text;
			this.retryAt = null;
		} else this.retryAt = this.t + RETRY_MS; // the 64 KiB cap: tried again
	}
}
