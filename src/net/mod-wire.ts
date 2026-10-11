/**
 * The `mod` frame event codec (spec C §5). One host tick sends one `mod` frame; its `ev` is a list
 * of events, each an array whose first item is the code. The host (Node) encodes, the browser
 * decodes, and the Go server relays `ev` unread. Numbers are rounded to 0.01 so an unchanged pose
 * encodes to the same bytes. The decoder is strict and never throws: a bad event is skipped, never
 * guessed at, because the bytes come from a process the browser does not control.
 */

/** The limits of one `mod` frame. `maxFrameBytes` and `maxEvents` equal the `MaxMod…` constants of `server/internal/proto/mods.go` (`protocol.test.ts` checks it). */
export const MOD_LIMITS = { maxEvents: 512, maxFrameBytes: 65536, maxString: 64, maxCells: 4096, maxToast: 120 } as const;

export const MOD_EVENT_CODES = ['ms', 'mm', 'mh', 'mr', 'mc', 'fs', 'fp', 'fb', 'fc', 'fk', 'sd', 'mk', 'hl', 'hb', 'hc', 'to', 'gv', 'lo'] as const;

export type Vec = [number, number, number];

export type ModEvent =
	| { c: 'ms'; id: number; model: string; x: number; y: number; z: number; yaw: number; tint: string | null }
	| { c: 'mm'; id: number; x: number; y: number; z: number; yaw: number }
	| { c: 'mh'; id: number }
	| { c: 'mr'; id: number; how: 0 | 1 } // 0 silent, 1 puff
	| { c: 'mc' }
	| { c: 'fs'; look: string; speed: number; arc: number; from: Vec; to: Vec }
	| { c: 'fp'; x: number; y: number; z: number; color: number; n: number }
	| { c: 'fb'; x: number; y: number; z: number; radius: number }
	| { c: 'fc'; key: string; cells: Vec[] | null; stage: number }
	| { c: 'fk'; prefix: string }
	| { c: 'sd'; name: string; at: Vec | null; gain: number }
	| { c: 'mk'; key: string; marker: { x: number; z: number; label: string; color: string } | null }
	| { c: 'hl'; row: string; text: string | null; color: string | null; big: boolean }
	| { c: 'hb'; row: string; fraction: number | null; color: string | null }
	| { c: 'hc' }
	| { c: 'to'; text: string; merge: string | null }
	| { c: 'gv'; item: string; count: number; hotbar: boolean }
	| { c: 'lo'; note: string };

/** Codes every player sees: the world of mobs, shots, effects and markers. */
export const BROADCAST_CODES: ReadonlySet<string> = new Set(['ms', 'mm', 'mh', 'mr', 'mc', 'fs', 'fp', 'fb', 'fc', 'fk', 'mk']);
/** Codes for one player: his HUD, toasts, gives and notes. `sd` is listed here because a sound may name one player; a `sd` sent without a target goes to all. */
export const PER_PLAYER_CODES: ReadonlySet<string> = new Set(['hl', 'hb', 'hc', 'to', 'gv', 'lo', 'sd']);

/** Round to 0.01. Never returns -0. */
export const round2 = (v: number): number => {
	const r = Math.round(v * 100) / 100;
	return r === 0 ? 0 : r;
};

const r3 = (v: Vec): Vec => [round2(v[0]), round2(v[1]), round2(v[2])];

/** Encode one event: the code first, numbers rounded to 0.01, integers (ids, counts, colours) as they are. */
export function encodeEvent(e: ModEvent): unknown[] {
	switch (e.c) {
		case 'ms': return ['ms', e.id, e.model, round2(e.x), round2(e.y), round2(e.z), round2(e.yaw), e.tint];
		case 'mm': return ['mm', e.id, round2(e.x), round2(e.y), round2(e.z), round2(e.yaw)];
		case 'mh': return ['mh', e.id];
		case 'mr': return ['mr', e.id, e.how];
		case 'mc': return ['mc'];
		case 'fs': return ['fs', e.look, round2(e.speed), round2(e.arc), r3(e.from), r3(e.to)];
		case 'fp': return ['fp', round2(e.x), round2(e.y), round2(e.z), e.color, e.n];
		case 'fb': return ['fb', round2(e.x), round2(e.y), round2(e.z), round2(e.radius)];
		case 'fc': return ['fc', e.key, e.cells, e.stage];
		case 'fk': return ['fk', e.prefix];
		case 'sd': return ['sd', e.name, e.at === null ? null : r3(e.at), round2(e.gain)];
		case 'mk': return ['mk', e.key, e.marker === null ? null : [round2(e.marker.x), round2(e.marker.z), e.marker.label, e.marker.color]];
		case 'hl': return ['hl', e.row, e.text, e.color, e.big];
		case 'hb': return ['hb', e.row, e.fraction === null ? null : round2(e.fraction), e.color];
		case 'hc': return ['hc'];
		case 'to': return ['to', e.text, e.merge];
		case 'gv': return ['gv', e.item, e.count, e.hotbar];
		case 'lo': return ['lo', e.note];
	}
}

// ── strict decode ──

const ROW = /^[A-Za-z0-9_-]{1,24}$/;
const HEX6 = /^#[0-9a-fA-F]{6}$/;

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isId = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
/** A string cut to `max`; undefined when it is not a string. */
const str = (x: unknown, max: number): string | undefined => (typeof x === 'string' ? x.slice(0, max) : undefined);
const isVec = (x: unknown): x is Vec => Array.isArray(x) && x.length === 3 && x.every(isNum);
const isCell = (x: unknown): x is Vec => Array.isArray(x) && x.length === 3 && x.every(isInt);
const colorOrNull = (x: unknown): string | null => (typeof x === 'string' && HEX6.test(x) ? x : null);

/** Decode one event, or null when its code is unknown or its shape is wrong. */
function decodeOne(a: unknown): ModEvent | null {
	if (!Array.isArray(a) || typeof a[0] !== 'string') return null;
	const n = a.length;
	const S = MOD_LIMITS.maxString;
	switch (a[0]) {
		case 'ms': {
			const model = str(a[2], S);
			if (n !== 8 || !isId(a[1]) || model === undefined || !isNum(a[3]) || !isNum(a[4]) || !isNum(a[5]) || !isNum(a[6])) return null;
			if (a[7] !== null && typeof a[7] !== 'string') return null;
			return { c: 'ms', id: a[1], model, x: a[3], y: a[4], z: a[5], yaw: a[6], tint: colorOrNull(a[7]) };
		}
		case 'mm':
			if (n !== 6 || !isId(a[1]) || !isNum(a[2]) || !isNum(a[3]) || !isNum(a[4]) || !isNum(a[5])) return null;
			return { c: 'mm', id: a[1], x: a[2], y: a[3], z: a[4], yaw: a[5] };
		case 'mh':
			return n === 2 && isId(a[1]) ? { c: 'mh', id: a[1] } : null;
		case 'mr':
			return n === 3 && isId(a[1]) && (a[2] === 0 || a[2] === 1) ? { c: 'mr', id: a[1], how: a[2] } : null;
		case 'mc':
			return n === 1 ? { c: 'mc' } : null;
		case 'fs': {
			const look = str(a[1], S);
			if (n !== 6 || look === undefined || !isNum(a[2]) || !isNum(a[3]) || !isVec(a[4]) || !isVec(a[5])) return null;
			return { c: 'fs', look, speed: a[2], arc: a[3], from: [a[4][0], a[4][1], a[4][2]], to: [a[5][0], a[5][1], a[5][2]] };
		}
		case 'fp':
			if (n !== 6 || !isNum(a[1]) || !isNum(a[2]) || !isNum(a[3]) || !isInt(a[4]) || !isInt(a[5])) return null;
			return { c: 'fp', x: a[1], y: a[2], z: a[3], color: a[4], n: a[5] };
		case 'fb':
			if (n !== 5 || !isNum(a[1]) || !isNum(a[2]) || !isNum(a[3]) || !isNum(a[4])) return null;
			return { c: 'fb', x: a[1], y: a[2], z: a[3], radius: a[4] };
		case 'fc': {
			const key = str(a[1], S);
			if (n !== 4 || key === undefined || !isInt(a[3])) return null;
			if (a[2] === null) return { c: 'fc', key, cells: null, stage: a[3] };
			if (!Array.isArray(a[2])) return null;
			const cells: Vec[] = [];
			for (const cell of a[2].slice(0, MOD_LIMITS.maxCells)) {
				if (!isCell(cell)) return null;
				cells.push([cell[0], cell[1], cell[2]]);
			}
			return { c: 'fc', key, cells, stage: a[3] };
		}
		case 'fk': {
			const prefix = str(a[1], S);
			return n === 2 && prefix !== undefined ? { c: 'fk', prefix } : null;
		}
		case 'sd': {
			const name = str(a[1], S);
			if (n !== 4 || name === undefined || !isNum(a[3])) return null;
			if (a[2] !== null && !isVec(a[2])) return null;
			return { c: 'sd', name, at: a[2] === null ? null : [a[2][0], a[2][1], a[2][2]], gain: a[3] };
		}
		case 'mk': {
			const key = str(a[1], S);
			if (n !== 3 || key === undefined) return null;
			if (a[2] === null) return { c: 'mk', key, marker: null };
			const m = a[2];
			if (!Array.isArray(m) || m.length !== 4 || !isNum(m[0]) || !isNum(m[1]) || typeof m[2] !== 'string' || typeof m[3] !== 'string' || !HEX6.test(m[3])) return null;
			return { c: 'mk', key, marker: { x: m[0], z: m[1], label: m[2].slice(0, S), color: m[3] } };
		}
		case 'hl': {
			if (n !== 5 || typeof a[1] !== 'string' || !ROW.test(a[1]) || typeof a[4] !== 'boolean') return null;
			if (a[2] !== null && typeof a[2] !== 'string') return null;
			return { c: 'hl', row: a[1], text: a[2] === null ? null : a[2].slice(0, MOD_LIMITS.maxToast), color: colorOrNull(a[3]), big: a[4] };
		}
		case 'hb':
			if (n !== 4 || typeof a[1] !== 'string' || !ROW.test(a[1])) return null;
			if (a[2] !== null && !isNum(a[2])) return null;
			return { c: 'hb', row: a[1], fraction: a[2], color: colorOrNull(a[3]) };
		case 'hc':
			return n === 1 ? { c: 'hc' } : null;
		case 'to': {
			const text = str(a[1], MOD_LIMITS.maxToast);
			if (n !== 3 || text === undefined) return null;
			if (a[2] !== null && typeof a[2] !== 'string') return null;
			return { c: 'to', text, merge: a[2] === null ? null : a[2].slice(0, S) };
		}
		case 'gv': {
			const item = str(a[1], S);
			if (n !== 4 || item === undefined || !isInt(a[2]) || typeof a[3] !== 'boolean') return null;
			return { c: 'gv', item, count: a[2], hotbar: a[3] };
		}
		case 'lo': {
			const note = str(a[1], MOD_LIMITS.maxToast);
			return n === 2 && note !== undefined ? { c: 'lo', note } : null;
		}
		default:
			return null;
	}
}

/**
 * Decode the `ev` of a `mod` frame. Strict and total: it never throws, a bad event is skipped, only the first
 * {@link MOD_LIMITS}.maxEvents items are read, and a non-array gives `[]`.
 */
export function decodeEvents(raw: unknown): ModEvent[] {
	if (!Array.isArray(raw)) return [];
	const out: ModEvent[] = [];
	for (const item of raw.slice(0, MOD_LIMITS.maxEvents)) {
		let e: ModEvent | null = null;
		try {
			e = decodeOne(item);
		} catch {
			e = null;
		}
		if (e !== null) out.push(e);
	}
	return out;
}

/** The most bytes of events one frame gets: 60,000 minus a generous allowance for `{"t":"mod","mod":"…","n":…,"to":…,"ev":[]}`. */
const GROUP_BYTES = 59_000;

/**
 * Encode and group events so that each group fits one `mod` frame (under 60,000 bytes and at most 512 events). [] for no events.
 * Spec §5 says one frame per tick; a split only happens for a very large crack group. A single event always fits: the largest
 * (`fc` with 4,096 cells) is about 57,500 bytes.
 */
export function splitEvents(evs: readonly ModEvent[]): unknown[][] {
	const groups: unknown[][] = [];
	let cur: unknown[] = [];
	let bytes = 0;
	for (const e of evs) {
		const enc = encodeEvent(e);
		const len = JSON.stringify(enc).length + 1;
		if (cur.length > 0 && (cur.length >= MOD_LIMITS.maxEvents || bytes + len > GROUP_BYTES)) {
			groups.push(cur);
			cur = [];
			bytes = 0;
		}
		cur.push(enc);
		bytes += len;
	}
	if (cur.length > 0) groups.push(cur);
	return groups;
}

/** The JSON `mod` frames for a tick's events (tests and the bandwidth fixture). `to` is left out when it is absent. */
export function encodeFrames(mod: string, n: number, evs: readonly ModEvent[], to?: number): string[] {
	return splitEvents(evs).map((ev) => JSON.stringify(to === undefined ? { t: 'mod', mod, n, ev } : { t: 'mod', mod, n, to, ev }));
}
