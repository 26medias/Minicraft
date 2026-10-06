/**
 * What a build bot saves (bots/.state/<stateDir>/<target>/<world>/<name>.json): the plan it is building, its elements
 * and their progress, the districts it finished, and the cells it owns. The format is shared by every build bot and
 * must stay readable by the live bots (only optional fields may be added).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Box, Col, Dir } from './geometry.js';
import type { Op } from './ops.js';

/** A street: centre-line cells `start + dir·k` for k in [0, len), 3 wide. */
export interface Segment { id: string; start: Col; dir: Dir; len: number; /** Cells each side of the centre line (default ROAD_HALF). */ half?: number }

export interface PlacedBuilding { kind: string; seed: number; origin: Col; front: Dir; floorY: number; box: Box; street?: string; /** A city building: the avenue pieces around its block. */ streets?: string[] }

export interface TownPlan {
	centre: Col; plazaY: number; style: string;
	segments: Segment[]; buildings: PlacedBuilding[]; lamps: Col[];
	/** The whole town's footprint (for the next town to keep clear of). */
	box: Box;
	/** A city: its grid of blocks (absent for a village). */
	grid?: { x0: number; z0: number; n: number };
	/**
	 * A road bot's plan is one road between two things other bots tagged (its `box` is the start cell, one wide). The ids
	 * are the geotags it joins; the keys find them again when a producer re-creates one with a new id (`endBy`,
	 * `targetBy`: the producers' NameKeys, since a key is only unique per tagger).
	 */
	link?: {
		endId: number; endKey: string; targetId: number; targetKey: string;
		endBy?: string; targetBy?: string;
		/** The backoff key of the end (`Backoff`). */
		endRef?: string;
		/** The standing cell the road starts from, `[x, y, z]`. */
		start?: [number, number, number];
		/** The two districts it joins (their `data.town`, with the tagger): one link per pair. */
		districts?: [string, string];
		/** The road's half-width (1 or 2), for the walk check. */
		half?: number;
		/** The planner's own route (road-router's `Route`), kept so the walk check can run again after the build. */
		route?: unknown;
		/** Set by the planner's `finish`: whether the built road passed its walk check, and why not. */
		verified?: boolean; why?: string;
	};
}

/**
 * An element's kind. The engine itself knows 'building' and 'lamps'; every other kind belongs to the planner that
 * created it (its `ops` draws it): 'plaza', 'well', 'street', 'link', 'road' today.
 */
export type ElementKind = string;

export interface TownElement {
	id: string; kind: ElementKind; label: string;
	building?: PlacedBuilding; segment?: Segment; cols?: Col[];
	status: 'todo' | 'building' | 'done' | 'abandoned'; why?: string;
	/** Computed when the element starts, from the world as it is then; `next` is the first op not yet done. */
	ops?: Op[]; next: number; placed: number; cleared: number; skipped: number; t?: number;
	/** Ops put off while a kid stood in the way: tried again after the rest. */
	deferred?: number[];
	/** Clears still to blast away in batches (cities with flattening blasts), before `ops`. */
	blast?: Op[];
	/** Shallow water in a building's lot, filled with its foundation before the blasts (estate bots). */
	water?: Op[];
	/**
	 * How the element starts when a kid's cell is near its ground: 'abandon' it, 'trim' the columns near (lamps), or
	 * 'allow' it (a path that joins Noah's build). Unset: by kind (lamps trim, link allow, otherwise abandon).
	 */
	nearKid?: 'abandon' | 'trim' | 'allow';
	/** What the planner that owns this kind needs to draw it again (a road run): plain JSON, the engine never reads it. */
	detail?: Record<string, unknown>;
}

export interface Town {
	id: string; style: string; plan: TownPlan; elements: TownElement[]; status: 'building' | 'done'; t: number; doneAt?: number;
	/** The kid builds (by key, and by box) a path was planned to, or found unreachable. */
	linked?: string[];
	linkedBoxes?: Box[];
}

export interface TownFile {
	v: 1; town: Town | null; past: Box[]; owned: Record<string, number>;
	/** Kinds built in finished districts (for 'once' buildings; written when a district moves to past). */
	pastKinds?: string[];
	/** The ids of the districts that moved to `past`: their geotags are kept (the sweep only touches the current district's). */
	pastTowns?: string[];
	/** Road ends (by `Backoff` key) that could not be routed or built: when to try each again (1, 2, 4, 8, 16 min). */
	endBackoff?: Record<string, EndBackoff>;
}

/** How many times an end failed in a row, and until when it is left alone. */
export interface EndBackoff { n: number; until: number }

/** The first wait after a failure; each further failure doubles it, up to 16 minutes. */
export const BACKOFF_BASE_MS = 60_000;
export const BACKOFF_MAX_DOUBLINGS = 4;

/** What a planner may ask about the ends it gave up on (kept in the state file, so a restart remembers). */
export interface Backoff {
	blocked(ref: string): boolean;
	/**
	 * Gives the end up: for the next wait of 1, 2, 4, 8, 16 minutes, or (`forever`) for good. A road left half-built
	 * (blocks placed) is never tried again: its debris is not natural, so a second route would detour round it and
	 * build a mostly parallel road, again and again.
	 */
	fail(ref: string, forever?: boolean): void;
	clear(ref: string): void;
}

export function backoffBook(file: TownFile, clock: () => number): Backoff {
	return {
		blocked: (ref) => (file.endBackoff?.[ref]?.until ?? 0) > clock(),
		fail(ref, forever = false) {
			const book = (file.endBackoff ??= {});
			const n = (book[ref]?.n ?? 0) + 1;
			// A give-up for good stays for good: a later plain fail must not turn it back into a timed wait.
			const perma = forever || book[ref]?.until === Number.MAX_SAFE_INTEGER;
			book[ref] = { n, until: perma ? Number.MAX_SAFE_INTEGER : clock() + BACKOFF_BASE_MS * 2 ** Math.min(n - 1, BACKOFF_MAX_DOUBLINGS) };
		},
		clear(ref) {
			if (file.endBackoff) delete file.endBackoff[ref];
		},
	};
}

export function townStatePath(stateRoot: string, target: string, world: string, name: string, dir = 'town'): string {
	return join(stateRoot, dir, target, world, `${name}.json`);
}

export function loadTownFile(path: string): TownFile {
	try {
		const f = JSON.parse(readFileSync(path, 'utf8')) as TownFile;
		if (f && f.v === 1 && f.owned && 'town' in f) return { ...f, past: f.past ?? [] };
	} catch {
		// missing or unreadable: a fresh file
	}
	return { v: 1, town: null, past: [], owned: {} };
}

export function saveTownFile(path: string, f: TownFile): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, JSON.stringify(f));
	renameSync(tmp, path);
}

/** The element's kid rule: its own, else by kind (the live state files predate the field). */
export const nearKidOf = (e: TownElement): 'abandon' | 'trim' | 'allow' => e.nearKid ?? (e.kind === 'lamps' ? 'trim' : e.kind === 'link' ? 'allow' : 'abandon');
