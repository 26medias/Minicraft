/**
 * The browser end of a multiplayer mod (siege spec C section 8, plan C3a.2). The rules run in the Node host; the browser only draws what the
 * host sends. `MpModLink` decodes each `mod` frame (the strict decoder of `mod-wire`), keeps a map from the host's mob ids to the renderer's, and
 * calls the same `createModDrawing` ports the browser host uses, plus the mod HUD and the toasts. It runs no rules and reads no world.
 *
 * - No switches (2026-10-12): a pack the world lists and this build knows is on for every player. main.ts calls `setSwitch(true)` once; the
 *   method stays because the `mod-up state` field `on` is how the host puts a player on its roster. Nothing in the UI turns it off.
 * - Zero cost: `buildMpLink` makes no object unless the world lists a pack this build knows. Even then the link registers no listener of its own
 *   (main.ts routes the frames).
 * - A `lo` event never reaches the link: main.ts takes it out first (`takeLostNotes`), because the treasure glue shows the one lost-treasure toast.
 * - Who a frame is for: the server routes each frame and CUTS `to` before the relay (protocol.md, `mod`). So every frame this link gets is
 *   for this player: a world frame (everybody) or his own per-player frame (`hl hb hc to gv lo sd`), and the two look alike. The link
 *   therefore applies every code from any frame. A `to` that is still on a frame (a test, a loopback) must be this player's id, else the frame is dropped.
 * - Timing: the host ticks every 100 ms but the network jitters. Moves are not applied on arrival. The moves of tick `n` are applied at
 *   `anchor + n * 100`, where the anchor is the arrival of the first frame plus 100 ms. It is set again when a frame is more than 150 ms away from
 *   its nominal arrival. `MobRenderer.move` slides each move over 100 ms, so there is no second interpolation. Everything else applies on arrival.
 * - Sends: `mod-up state` after the first `setSwitch` and after every `mod-reset` (`fresh: true`), then on a change, at most 4 a second
 *   (a coalesced change is sent by `update`). `mod-up craft` after a craft. `mod-up code` after a test code (`sendCode`). The server limit is 4 a second with a burst of 8.
 * - Craft mark: `mod-up craft` is one frame, and the server drops it when no host is connected. So a block craft of a pack recipe also puts the
 *   recipe id in the player's research list (`markCrafted`, main.ts). The list is saved with the extras and sent in every `mod-up state`, so the
 *   host learns the fact when it comes up or when the player joins its roster. The pack rules read the mark with `hasResearch`.
 */
import type { ModMsg, Welcome } from '../net/protocol';
import { decodeEvents, type ModEvent } from '../net/mod-wire';
import type { ModHud } from '../ui/mod-hud';
import { normalizeCode } from '../data/normalize-code';
import { resolveGive } from './api';
import { CORE_RESEARCH_IDS } from '../game/research';
import type { ModDrawing } from './mod-drawing';
import { AWAKE_TOAST, SLEEPING_LINE_FRIEND, SLEEPING_TOAST } from './mp-text';
import type { CraftKind, ModMarker, PackDef } from './types';

/** The part of the mod HUD the link writes. */
export type ModHudSink = Pick<ModHud, 'setLine' | 'setBar' | 'clearMod'>;

export type LinkDeps = {
	welcome: Pick<Welcome, 'mods' | 'hosts' | 'you'>;          // mods and hosts may be undefined (an old server)
	packs: readonly PackDef[];
	send(msg: object): boolean;
	drawing: ModDrawing; hud: ModHudSink; toast(text: string, opts?: { merge?: string }): void;
	give(item: string, count: number, hotbar: boolean): boolean;       // main.ts: inventory + hotbar + autosave
	regrantTreasure(): void;                                            // the idempotent treasure grant (C3b.1)
	onPackOff(): void;                                                  // the pack left `mods` (a server without it); main.ts shows the toast
	research(): string[]; nowMs(): number;
	markCrafted(recipe: string): void;                                  // main.ts: add the recipe id to the research list (once) and save
};

/** One host tick, in milliseconds. */
const TICK_MS = 100;
/** The anchor is set again when a frame arrives this far from its nominal time. */
const DRIFT_MS = 150;
/** The most `mod-up` messages a second (the server allows 4, with a burst of 8). */
const SENDS_PER_SECOND = 4;
/** The most research ids and the longest id in a state (the pack check keeps real packs under both; the server frame limit is 1 KiB). */
/** The longest code text sent (the host reads 64; the server frame limit is 1 KiB). */
const CODE_TEXT_MAX = 40;
const RESEARCH_MAX = 16;
const RESEARCH_ID_MAX = 32;

type Due = { due: number; moves: Extract<ModEvent, { c: 'mm' }>[] };

type PackState = {
	pack: PackDef;
	/** Host mob id to renderer id, and the tint the host asked for. */
	mobs: Map<number, { rid: number; tint: string | null }>;
	/** Pack-relative marker key to marker. */
	markers: Map<string, ModMarker>;
	/** Pack-relative key of every crack group drawn. */
	cracks: Set<string>;
	/** HUD rows that hold a line or a bar. */
	hud: Map<string, { line: boolean; bar: boolean }>;
	/** Frames of moves waiting for their time, oldest first. */
	queue: Due[];
	anchor: number | null;
	lastDue: number;
};

export class MpModLink {
	private readonly states = new Map<string, PackState>();
	private listed = new Set<string>();
	private on = false;
	private away = false;
	private switchSet = false;
	private freshPending = true;
	private dirty = false;
	private readonly sentAt: number[] = [];
	private hostUp: boolean | null;
	private sleepingShown = false;
	private lastN = -1;
	private markerCache: ModMarker[] | null = [];
	private disposed = false;

	constructor(private readonly deps: LinkDeps) {
		this.listed = new Set(deps.welcome.mods ?? []);
		const first = this.served()[0];
		const hosts = deps.welcome.hosts;
		this.hostUp = hosts === undefined || first === undefined ? null : hosts.includes(first.name);
	}

	/** The packs this build knows and the world lists. */
	private served(): PackDef[] {
		return this.deps.packs.filter((p) => this.listed.has(p.name));
	}

	private stateOf(pack: PackDef): PackState {
		let st = this.states.get(pack.name);
		if (st === undefined) {
			st = { pack, mobs: new Map(), markers: new Map(), cracks: new Set(), hud: new Map(), queue: [], anchor: null, lastDue: 0 };
			this.states.set(pack.name, st);
		}
		return st;
	}

	/** Stores the player switch (main.ts sets it on once; see the header). When it turns on the drawing is prepared (before any `mobs.spawn`); when it turns off everything drawn goes. Sends the state. */
	setSwitch(on: boolean): void {
		if (this.disposed) return;
		const changed = on !== this.on;
		const first = !this.switchSet;
		this.switchSet = true;
		this.on = on;
		if (changed && on) this.deps.drawing.prepare(this.served().map((p) => p.name));
		if (changed && !on) this.clearAll();
		if (changed || first) this.sendState(true);
	}

	setAway(away: boolean): void {
		if (this.disposed || away === this.away) return;
		this.away = away;
		this.sendState(false);
	}

	/** The world's list of enabled mods changed. A pack that left the list is cleared at once, then `onPackOff` runs (only for a player whose switch is on). */
	onMods(mods: string[]): void {
		if (this.disposed) return;
		const before = this.listed;
		this.listed = new Set(Array.isArray(mods) ? mods : []);
		let gone = false;
		for (const name of before) {
			if (this.listed.has(name)) continue;
			const known = this.states.get(name);
			if (known !== undefined) this.clearPack(known);
			if (this.deps.packs.some((p) => p.name === name)) gone = true;
		}
		let added = false;
		for (const name of this.listed) if (!before.has(name) && this.deps.packs.some((p) => p.name === name)) added = true;
		if (added && this.switchSet) {
			if (this.on) this.deps.drawing.prepare(this.served().map((p) => p.name));
			this.freshPending = true;
			this.sendState(true);
		}
		if (gone && this.on) this.deps.onPackOff();
	}

	/** The host process came up or went down (the server's 15 s rule). Down: the drawings go and a switched-on player hears it once. */
	onHost(up: boolean): void {
		if (this.disposed) return;
		this.hostUp = up;
		if (!up) {
			this.clearAll();
			if (this.on && !this.sleepingShown) {
				this.sleepingShown = true;
				this.deps.toast(SLEEPING_TOAST);
			}
			return;
		}
		if (this.sleepingShown) {
			this.sleepingShown = false;
			if (this.on) this.deps.toast(AWAKE_TOAST);
		}
	}

	/** The host's connection to this world opened or closed: drop everything drawn and report with `fresh: true`, so the host sends a baseline. */
	onReset(): void {
		if (this.disposed) return;
		this.clearAll();
		this.freshPending = true;
		this.sendState(true);
	}

	onFrame(m: ModMsg): void {
		if (this.disposed || m === null || typeof m !== 'object') return;
		const pack = this.served().find((p) => p.name === m.mod);
		if (pack === undefined) return;
		if (typeof m.n !== 'number' || !Number.isSafeInteger(m.n) || m.n < 0) return;
		const mine = this.deps.welcome.you;
		if (m.to !== undefined && m.to !== mine) return;
		if (!this.on) return;
		const st = this.stateOf(pack);
		// Every frame keeps the clock, with or without moves (the first one sets the anchor).
		const due = this.on ? this.schedule(st, m.n) : 0;
		let moves: Due['moves'] | null = null;
		for (const e of decodeEvents(m.ev)) {
			if (e.c === 'mm') {
				(moves ??= []).push(e);
				continue;
			}
			this.apply(st, e);
		}
		this.lastN = m.n;
		if (moves !== null) st.queue.push({ due, moves });
	}

	/** Applies one event that is not a move. */
	private apply(st: PackState, e: ModEvent): void {
		const { drawing, hud } = this.deps;
		const name = st.pack.name;
		switch (e.c) {
			case 'ms': {
				const old = st.mobs.get(e.id);
				if (old !== undefined) drawing.ports.mobs.remove(old.rid, 'silent');
				st.mobs.delete(e.id);
				const rid = drawing.ports.mobs.spawn(name, e.model, e.x, e.y, e.z, e.yaw, e.tint ?? undefined);
				if (rid >= 0) st.mobs.set(e.id, { rid, tint: e.tint });
				break;
			}
			case 'mh': { const mob = st.mobs.get(e.id); if (mob !== undefined) drawing.ports.mobs.hurt(mob.rid); break; }
			case 'mr': {
				const mob = st.mobs.get(e.id);
				if (mob === undefined) break;
				st.mobs.delete(e.id);
				drawing.ports.mobs.remove(mob.rid, e.how === 1 ? 'puff' : 'silent');
				break;
			}
			case 'mc': st.mobs.clear(); st.queue.length = 0; drawing.ports.mobs.clear(name); break;
			case 'fs': {
				const from = { x: e.from[0], y: e.from[1], z: e.from[2] }, to = { x: e.to[0], y: e.to[1], z: e.to[2] };
				drawing.ports.fx.shot(name, from, to, e.arc !== 0 ? { speed: e.speed, look: e.look, arc: e.arc } : { speed: e.speed, look: e.look });
				break;
			}
			case 'fp': drawing.ports.fx.puff(e.x, e.y, e.z, { color: e.color, n: e.n }); break;
			case 'fb': drawing.ports.fx.blast(e.x, e.y, e.z, e.radius); break;
			case 'fc':
				if (e.cells === null) st.cracks.delete(e.key);
				else st.cracks.add(e.key);
				drawing.ports.fx.cracks(`mod:${name}:${e.key}`, e.cells === null ? null : e.cells.map((c) => ({ x: c[0], y: c[1], z: c[2] })), e.stage);
				break;
			case 'fk':
				for (const key of [...st.cracks]) if (key.startsWith(e.prefix)) st.cracks.delete(key);
				drawing.ports.fx.clearCracks(`mod:${name}:${e.prefix}`);
				break;
			case 'sd': drawing.ports.sound.play(name, e.name, e.at === null ? null : { x: e.at[0], y: e.at[1], z: e.at[2] }, e.gain); break;
			case 'mk':
				if (e.marker === null) st.markers.delete(e.key);
				else st.markers.set(e.key, e.marker);
				this.markerCache = null;
				break;
			case 'hl': {
				const opts: { row: string; color?: string; big?: boolean } = { row: e.row };
				if (e.color !== null) opts.color = e.color;
				if (e.big) opts.big = true;
				hud.setLine(name, e.text, opts);
				const row = st.hud.get(e.row) ?? { line: false, bar: false };
				row.line = e.text !== null;
				this.keepRow(st, e.row, row);
				break;
			}
			case 'hb': {
				hud.setBar(name, e.fraction, e.color !== null ? { row: e.row, color: e.color } : { row: e.row });
				const row = st.hud.get(e.row) ?? { line: false, bar: false };
				row.bar = e.fraction !== null;
				this.keepRow(st, e.row, row);
				break;
			}
			case 'hc': hud.clearMod(name); st.hud.clear(); break;
			// The wire carries the merge key as the host core made it, `<pack>:<key>`, so clearMod(pack) finds it. The link adds no second prefix.
			case 'to': this.deps.toast(e.text, e.merge === null ? undefined : { merge: e.merge }); break;
			case 'gv': {
				const give = resolveGive(e.item, e.count, e.hotbar, { isPackOn: (p) => this.on && this.listed.has(p) });
				if (give !== null) this.deps.give(give.item, e.count, give.hotbar);
				break;
			}
			case 'lo': break;                                           // main.ts took it out already; a second toast would double the first
			case 'mm': break;
		}
	}

	private keepRow(st: PackState, name: string, row: { line: boolean; bar: boolean }): void {
		if (row.line || row.bar) st.hud.set(name, row);
		else st.hud.delete(name);
	}

	/** The time tick `n` is due: `anchor + n * 100`. The anchor is set by the first frame and again when a frame is over 150 ms from its nominal arrival. Never earlier than the last one. */
	private schedule(st: PackState, n: number): number {
		const now = this.deps.nowMs();
		if (st.anchor === null || Math.abs(now - (st.anchor + n * TICK_MS - TICK_MS)) > DRIFT_MS) st.anchor = now + TICK_MS - n * TICK_MS;
		const due = Math.max(st.anchor + n * TICK_MS, st.lastDue);
		st.lastDue = due;
		return due;
	}

	/** The renderer's own clock moves mobs; this applies the moves that are due, and sends a state that waited for the rate limit. */
	update(_dtMs: number): void {
		if (this.disposed) return;
		const now = this.deps.nowMs();
		for (const st of this.states.values()) {
			if (st.queue.length === 0) continue;
			let k = 0;
			while (k < st.queue.length && st.queue[k].due <= now) {
				for (const e of st.queue[k].moves) {
					const mob = st.mobs.get(e.id);
					if (mob !== undefined) this.deps.drawing.ports.mobs.move(mob.rid, e.x, e.y, e.z, e.yaw);
				}
				k++;
			}
			if (k > 0) st.queue.splice(0, k);
		}
		if (this.dirty) this.sendState(false);
	}

	/** The server made a kingdom of ours end. The treasure comes back to the bar on our own `kingdom-gone`, whatever the switch says. */
	onKingdomGone(owner: string, youKey: string): void {
		if (this.disposed) return;
		if (owner === youKey) this.deps.regrantTreasure();
	}

	/** What to do with an edit by another player: `by` 0 is the host (a mod), so no friend swing and no friend sound. */
	onRemoteEdit(by: number): { swing: boolean; sound: boolean } {
		return by === 0 ? { swing: false, sound: false } : { swing: true, sound: true };
	}

	/**
	 * Tells the host about a craft of a pack recipe. A research craft also sends the new research list. A block craft of a recipe of the pack
	 * also leaves the craft mark (see the header), so a host that was down, or did not have the player on its roster, still learns it.
	 */
	sendCraft(recipe: string, kind: CraftKind): void {
		if (this.disposed || !this.on) return;
		const pack = this.served()[0];
		if (pack === undefined) return;
		// A core research is the browser's own: the host hears only the research of a pack it runs (other crafts go as before).
		if (kind === 'research' && !pack.research.some((r) => r.id === recipe)) return;
		if (kind === 'block' && pack.recipes.some((r) => r.id === recipe)) this.deps.markCrafted(recipe);
		this.deps.send({ t: 'mod-up', mod: pack.name, kind: 'craft', data: { recipe, kind } });
		this.note(this.deps.nowMs());
		if (kind === 'research') this.sendState(false);
	}

	/** The `mk` markers of every served pack, for the M map. The minimap gets none. */
	markers(): ModMarker[] {
		if (this.markerCache === null) {
			const out: ModMarker[] = [];
			for (const st of this.states.values()) for (const m of st.markers.values()) out.push(m);
			this.markerCache = out;
		}
		return this.markerCache;
	}

	/**
	 * A test code the player typed in the I screen (no switches, 2026-10-12). Only a text whose folded form is in the `codes` of a pack this world
	 * lists is taken: the text goes to the host as `mod-up code`, and the host answers with a toast. Any other text is not taken, so an ordinary
	 * search is neither sent nor swallowed. Returns true when the text was taken (the caller empties the box). While the host is known to be
	 * down nothing is sent and the player hears "The siege is sleeping." at once: the code is not queued.
	 */
	sendCode(text: string): boolean {
		if (this.disposed || !this.on) return false;
		const key = normalizeCode(text);
		if (key === '') return false;
		const pack = this.served().find((p) => (p.codes ?? []).includes(key));
		if (pack === undefined) return false;
		if (this.hostUp === false) {
			this.deps.toast(SLEEPING_TOAST);
			return true;
		}
		const sent = this.deps.send({ t: 'mod-up', mod: pack.name, kind: 'code', data: { text: text.slice(0, CODE_TEXT_MAX) } });
		if (sent) this.note(this.deps.nowMs());
		return true;
	}

	/** The line while the host sleeps (the Esc panel is gone; nothing draws it today). */
	hostLine(): string | null {
		return this.hostUp === false ? SLEEPING_LINE_FRIEND : null;
	}

	hostSleepingShown(): boolean {
		return this.sleepingShown;
	}

	debugState(): { mobs: number; tints: (string | null)[]; hud: string[]; markers: number; cracks: number; on: boolean; hostUp: boolean | null; lastN: number } {
		let mobs = 0, markers = 0, cracks = 0;
		const tints: (string | null)[] = [], hud: string[] = [];
		for (const st of this.states.values()) {
			mobs += st.mobs.size; markers += st.markers.size; cracks += st.cracks.size;
			for (const m of st.mobs.values()) tints.push(m.tint);
			for (const row of st.hud.keys()) hud.push(row);
		}
		return { mobs, tints, hud, markers, cracks, on: this.on, hostUp: this.hostUp, lastN: this.lastN };
	}

	dispose(): void {
		if (this.disposed) return;
		this.clearAll();
		this.disposed = true;
	}

	// ---- sends ----

	/** True when a non-forced send is allowed now: fewer than 4 in the last second. */
	private canSend(now: number): boolean {
		while (this.sentAt.length > 0 && this.sentAt[0] <= now - 1000) this.sentAt.shift();
		return this.sentAt.length < SENDS_PER_SECOND;
	}

	private note(now: number): void {
		this.sentAt.push(now);
	}

	/** Sends the state of every served pack. `force` skips the rate limit (a first state, a reset): the server's burst of 8 holds it. */
	private sendState(force: boolean): void {
		const now = this.deps.nowMs();
		if (!force && !this.canSend(now)) { this.dirty = true; return; }
		const packs = this.served();
		if (packs.length === 0) { this.dirty = false; return; }
		// The host reads the research of its packs; a core research (the Build tab) is the browser's own and takes no place in the 16.
		const research = this.deps.research().filter((r) => !CORE_RESEARCH_IDS.has(r)).slice(0, RESEARCH_MAX).map((r) => r.slice(0, RESEARCH_ID_MAX));
		let ok = true;
		for (const p of packs) {
			const sent = this.deps.send({ t: 'mod-up', mod: p.name, kind: 'state', data: { on: this.on, away: this.away, research, fresh: this.freshPending } });
			ok = ok && sent;
		}
		this.note(now);
		if (ok) { this.freshPending = false; this.dirty = false; } else this.dirty = true;
	}

	// ---- clearing ----

	/** Takes down everything of one pack: mobs, markers, cracks, HUD rows and the moves waiting. */
	private clearPack(st: PackState): void {
		const name = st.pack.name;
		this.deps.drawing.ports.mobs.clear(name);
		this.deps.drawing.ports.fx.clearCracks(`mod:${name}:`);
		this.deps.hud.clearMod(name);
		st.mobs.clear(); st.cracks.clear(); st.hud.clear(); st.queue.length = 0;
		st.anchor = null; st.lastDue = 0;
		if (st.markers.size > 0) { st.markers.clear(); this.markerCache = null; }
	}

	private clearAll(): void {
		for (const st of this.states.values()) this.clearPack(st);
		this.lastN = -1;
	}
}

/** The link, or null when the world lists no pack this build knows (a missing `mods` field is an empty list). Nothing else is built or sent. */
export function buildMpLink(deps: LinkDeps): MpModLink | null {
	const mods = deps.welcome.mods ?? [];
	if (!deps.packs.some((p) => mods.includes(p.name))) return null;
	return new MpModLink(deps);
}
