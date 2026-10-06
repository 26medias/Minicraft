/**
 * The engine's geotag layer (docs/geotags.md): after an element is built it tells the world what it made, as geotags
 * the planner describes (`Planner.tags`). Best-effort and never in the way: the work runs on its own queue, the build
 * loop never awaits it, and the first refusal that retrying cannot cure (`unsupported`, `full`, `denied`, `not-yours`,
 * any other server code, a join that never completes) is logged once and switches tagging off for the session. The
 * SDK's `closed` and `timeout` say nothing about the server (a reconnect rejects every request in flight), so they are
 * logged as `geotags-retry` and the next `sync` or `reconcile` redoes the work. Every tag has a key
 * `<town-id>/<element-id>/<role>`, so a restart finds its own tags and a retry can never duplicate one.
 */
import type { GeoTag } from 'minicraft-bot';
import { tagErrorCode } from '../../port.js';
import type { Body, WorldView } from '../../port.js';
import type { Col } from './geometry.js';
import type { PlannerTags } from '../planners/planner.js';
import type { PlacedBuilding, Town, TownFile } from './state.js';

/** How far from where a new district's road lands an older district's open end may be, and still be the one it closed. */
export const CLOSE_RADIUS = 12;

/** How long the join may take to deliver its last `tags` page before tagging is given up for the session. */
export const READY_TIMEOUT_MS = 30_000;

/** The error codes that do not switch tagging off: the connection dropped or the ack was late, not "no". */
export const RETRY_CODES: ReadonlySet<string> = new Set(['closed', 'timeout']);

export const tagKey = (town: string, element: string, role: string): string => `${town}/${element}/${role}`;

/** The three parts of a key made by `tagKey`; null for any other key (a tag this layer never made). */
export function parseTagKey(key: string): { town: string; element: string; role: string } | null {
	const i = key.indexOf('/'), j = key.lastIndexOf('/');
	if (i <= 0 || j <= i + 1 || j === key.length - 1) return null;
	return { town: key.slice(0, i), element: key.slice(i + 1, j), role: key.slice(j + 1) };
}

/** The server's NameKey of a player name: trim, NFC, lower-case, NFC (`proto.NameKey`; the SDK's `BotClient.nameKey`; spec §3.4). */
export const nameKey = (name: string): string => name.trim().normalize('NFC').toLowerCase().normalize('NFC');

const canon = (v: unknown): string => {
	if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
	if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
	return JSON.stringify(v) ?? 'null';
};

/** What makes two tags the same claim: everything the producer sets (the key names the tag, the rest is compared). */
export const tagSignature = (t: { type: string; box: readonly number[]; visible?: boolean; label?: string; data?: Record<string, unknown> }): string =>
	canon([t.type, t.box, t.visible ?? false, t.label ?? '', t.data ?? {}]);

export interface Tagger {
	/** Queues: close the road ends the district's road joined, then assert every wanted tag that is not yet in the world. */
	sync(): void;
	/** Queues, after the join's last page: learn what this bot already tagged, sweep the current district's tags whose element is gone, then `sync`. */
	reconcile(): void;
	/** Stops waiting for a join that never finishes; queued work ends at its next step. */
	close(): void;
	/** Resolves when everything queued so far has run. */
	idle(): Promise<void>;
	readonly off: boolean;
}

export interface TaggerOpts {
	name: string; body: Body; world: WorldView; file: TownFile; tags: PlannerTags;
	/** A building's door x (the blueprint's `doorX`), or null. */
	doorX: (t: Town, b: PlacedBuilding) => number | null;
	log: (o: Record<string, unknown>) => void; clock: () => number;
	readyTimeoutMs?: number;
}

export function createTagger(o: TaggerOpts): Tagger {
	const geo = o.world.geotags!;
	const mine = nameKey(o.name);
	const types = new Set(o.tags.types);
	/** Tags known to be in the world: key → the id and what it says. */
	const asserted = new Map<string, { id: number; sig: string }>();
	let off = false;
	let closed = false;
	let wake: (() => void) | null = null;
	let queue: Promise<void> = Promise.resolve();

	const say = (line: Record<string, unknown>) => {
		try {
			o.log(line);
		} catch {
			/* a logger that throws must not break the build */
		}
	};
	const fail = (what: string, err: unknown) => {
		const code = tagErrorCode(err);
		// The connection dropped or the ack was late: nothing says the server refuses. The job stops here (the rest of
		// it is redone), tagging stays on, and the next `sync` or `reconcile` does the missing work (keys make that safe).
		if (RETRY_CODES.has(code)) {
			say({ k: 'geotags-retry', t: o.clock(), what, err: code });
			return;
		}
		if (off) return;
		off = true;
		say({ k: 'geotags-off', t: o.clock(), what, err: code });
	};
	const enqueue = (what: string, job: () => Promise<void>) => {
		queue = queue.then(async () => {
			if (off || closed) return;
			try {
				await job();
			} catch (err) {
				fail(what, err);
			}
		});
	};

	async function whenReady(): Promise<void> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const gate = new Promise<'timeout' | 'closed'>((res) => {
			timer = setTimeout(() => res('timeout'), o.readyTimeoutMs ?? READY_TIMEOUT_MS);
			wake = () => res('closed');
		});
		try {
			const r = await Promise.race([geo.ready.then(() => 'ready' as const), gate]);
			if (r === 'timeout') throw new Error('ready-timeout: the join never delivered its last tags page');
		} finally {
			clearTimeout(timer);
			wake = null;
		}
	}

	/**
	 * Closes the older district's end that this district's road lands beside (the tagger owns `open`, spec §3.7). The
	 * nearest end is chosen whether or not it is already closed, and a closed one is left alone: choosing among the
	 * open ones only would close the next-nearest end on every later `sync`.
	 */
	async function closeJoined(t: Town): Promise<void> {
		const at: Col | null = o.tags.joinedAt(t);
		if (!at) return;
		let best: GeoTag | null = null, bestD = Infinity;
		for (const e of geo.query({ tagger: mine, type: 'road-end', near: { x: at.x, y: t.plan.plazaY, z: at.z, r: CLOSE_RADIUS } })) {
			if (parseTagKey(e.key)?.town === t.id) continue;
			const a = e.data.approach as number[] | undefined;
			if (!a) continue;
			const d = Math.hypot(a[0] - at.x, a[2] - at.z);
			if (d <= CLOSE_RADIUS && d < bestD) {
				best = e;
				bestD = d;
			}
		}
		if (!best || best.data.open === false) return;
		const u = await o.body.updateTag(best.id, { data: { ...best.data, open: false } });
		asserted.set(best.key, { id: u.id, sig: tagSignature(u) });
	}

	async function assertWanted(t: Town): Promise<void> {
		for (const w of o.tags.wanted(t, (b) => o.doorX(t, b), { world: o.world, geo })) {
			if (off || closed) return;
			const sig = tagSignature(w);
			if (asserted.get(w.key)?.sig === sig) continue;
			const tag = await o.body.tag(w);
			asserted.set(w.key, { id: tag.id, sig: tagSignature(tag) });
		}
	}

	async function syncJob(): Promise<void> {
		const t = o.file.town;
		if (!t) return;
		await closeJoined(t);
		await assertWanted(t);
	}

	async function reconcileJob(): Promise<void> {
		await whenReady();
		if (closed) return;
		const own = geo.query({ tagger: mine }).filter((t) => types.has(t.type) && parseTagKey(t.key) !== null);
		asserted.clear();
		for (const t of own) asserted.set(t.key, { id: t.id, sig: tagSignature(t) });
		// Sweep: only the tags of the CURRENT district whose element its state no longer has. A tag of any other
		// district is kept: a known past one silently, an unknown one (a lost or rolled-back state file: the roads are
		// still standing) with a `geotag-orphan` line, because deleting their tags is strictly worse than leaving them.
		const town = o.file.town;
		const past = new Set(o.file.pastTowns ?? []);
		const elements = new Set(town?.elements.map((e) => e.id));
		for (const t of own) {
			const k = parseTagKey(t.key)!;
			if (!town || k.town !== town.id) {
				if (!past.has(k.town)) say({ k: 'geotag-orphan', t: o.clock(), key: t.key });
				continue;
			}
			if (elements.has(k.element)) continue;
			await o.body.removeTag(t.id);
			asserted.delete(t.key);
			say({ k: 'geotag-swept', t: o.clock(), key: t.key });
		}
		await syncJob();
	}

	// A planner that names tag types to watch (a link's ends) runs `wanted` again whenever anyone sets one: a producer that
	// re-creates an end under a new id gets the link's refs re-written. One pending job at a time, so a burst is one run.
	const watched = new Set(o.tags.watches ?? []);
	let kicked = false;
	const unwatch = watched.size
		? geo.on('set', (tag) => {
			if (!watched.has(tag.type) || kicked) return;
			kicked = true;
			enqueue('resync', async () => {
				kicked = false;
				await syncJob();
			});
		})
		: null;

	return {
		sync: () => enqueue('sync', syncJob),
		reconcile: () => enqueue('reconcile', reconcileJob),
		close() {
			closed = true;
			wake?.();
			unwatch?.();
		},
		idle: () => queue,
		get off() {
			return off;
		},
	};
}
