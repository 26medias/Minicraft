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
