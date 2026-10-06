/**
 * A planner decides where a build bot builds and what goes where. The engine (engine/engine.ts) runs it in two steps
 * per attempt: `search` (synchronous, driven in slices so the bot never stops answering the server) finds a site and
 * returns a candidate; `decide` (asynchronous: it may ask Jev through the selector) turns the candidate into a plan and
 * its elements in build order. Everything about moving, editing safely, blasting, persistence and kid rules is the
 * engine's: a planner only reads the world.
 */
import type { TagInput } from 'minicraft-bot';
import type { Ownership } from '../../brain2/ownership.js';
import type { GeotagView, WorldView } from '../../port.js';
import type { Vec3 } from '../../types.js';
import type { TownStyle } from '../library/styles.data.js';
import type { Box, Col } from '../engine/geometry.js';
import type { KidBuild } from '../engine/kid-builds.js';
import type { Op } from '../engine/ops.js';
import type { Backoff, PlacedBuilding, Town, TownElement, TownPlan } from '../engine/state.js';
import type { LotLimits, Terrain } from '../engine/terrain.js';
import type { Selector } from '../selectors/selector.js';

export interface SearchCtx {
	world: WorldView; own: Ownership; spawn: Vec3;
	/** Where to look from, and how far (the engine widens maxR when a search finds nothing). */
	anchor: Col; minR: number; maxR: number;
	/** The ground rules for this radius (kids, other builds, the kid distance). */
	terrain: Terrain;
	/** The style the engine drew for this attempt (or the --style override). */
	style: TownStyle;
	/** --style, when given (a village then uses it instead of the land's). */
	styleOverride: TownStyle | null;
	/** The bot's style family, filtered to known blocks. */
	styles: readonly TownStyle[];
	/** The bot's rng: rules planners draw from it exactly as before the refactor (the golden test checks). */
	rng: () => number;
	/** The bot flattens lots with blasts (deeper cuts allowed). */
	blasting: boolean;
	/** Kinds built in this bot's earlier districts (for 'once' buildings). */
	pastKinds: readonly string[];
	/** The road ends this bot gave up on, and until when (a road bot only; saved in the state file). */
	backoff: Backoff;
}

/** What the engine tells a planner whose bot has `anchor: 'end'`, before its search. */
export interface AnchorCtx {
	world: WorldView;
	/** Where the engine would have looked from: the nearest kid, else the spawn. */
	from: Col;
	spawn: Vec3;
	backoff: Backoff;
	clock: () => number;
}

/** What the engine tells a planner when every element of its district is done or abandoned, before it counts as done. */
export interface FinishCtx {
	world: WorldView;
	backoff: Backoff;
	log: (o: Record<string, unknown>) => void;
	clock: () => number;
	save: () => void;
}

/** What `wanted` may read besides the district's state: the world and its geotags (a road's link finds its ends by key). */
export interface TagCtx { world: WorldView; geo: GeotagView }

export type SearchResult<C> = { candidate: C } | { candidate: null; counts: Record<string, number>; tried: number };

export interface DecideCtx extends SearchCtx {
	/** Earlier districts (this bot's and its siblings'): a city joins the nearest with a road. */
	olderBoxes: readonly Box[];
	selector: Selector;
	log: (o: Record<string, unknown>) => void;
	clock: () => number;
	/** True once the bot is stopping: check between questions. */
	stopped: () => boolean;
}

export interface ExtrasCtx {
	world: WorldView; own: Ownership; spawn: Vec3; kidDist: number;
	/** Noah's protected builds as last found (lenient kid rules only). */
	kidBuilds: () => readonly KidBuild[];
	refreshBuilds: (centre: Col, r: number) => void;
	log: (o: Record<string, unknown>) => void; clock: () => number; save: () => void;
}

export interface OrderCtx {
	selector: Selector;
	log: (o: Record<string, unknown>) => void;
	/** The nearest player (not a bot), if any. */
	kid: Col | null;
	save: () => void;
}

/** A geotag a planner wants on the world: `key` is `<town-id>/<element-id>/<role>` (engine/tagging.ts `tagKey`). */
export type WantedTag = Omit<TagInput, 'key' | 'data'> & { key: string; data: Record<string, unknown> };

/**
 * What a planner tells the geotag layer (engine/tagging.ts) about its district. Pure: no world, no I/O. A planner
 * without `tags` leaves its districts untagged.
 */
export interface PlannerTags {
	/** The tag types this planner makes: the only ones the sweep may remove. */
	readonly types: readonly string[];
	/**
	 * The tags of every finished element of `t` (status 'done', nothing skipped; never an abandoned or partly skipped
	 * one): all of them, every time, so the same state always gives the same list. `doorX` is a building's door x.
	 */
	wanted(t: Town, doorX: (b: PlacedBuilding) => number | null, ctx?: TagCtx): WantedTag[];
	/** Tag types whose being set by anyone (a producer re-creating a road end) runs `wanted` again: a link keeps its refs current. */
	readonly watches?: readonly string[];
	/** Where the district's road to an older district lands on that district, once the road is built; else null. */
	joinedAt(t: Town): Col | null;
}

export interface Planner<C = unknown> {
	readonly id: string;
	/**
	 * 'strict': any kid edit is a kid cell, plans keep 12 from them, the stop signal holds (villages).
	 * 'lenient': Julien's kid-help rule (engine/kid-builds.ts): only a kid's real builds count, no stop signal (cities).
	 */
	readonly kidRules: 'strict' | 'lenient';
	/** How much a lot may be cut or filled; `blasting` when the bot flattens with blasts. */
	lotLimits(blasting: boolean): LotLimits;
	/** One search at ctx.maxR. */
	search(ctx: SearchCtx): Generator<void, SearchResult<C>>;
	/** The plan and its elements, in build order. */
	decide(c: C, ctx: DecideCtx): Promise<{ plan: TownPlan; elements: TownElement[] }>;
	/**
	 * The edits for an element of a kind this planner owns (anything but 'building' and 'lamps'); null: not mine.
	 * Every element it owns must carry `cols` or `segment` (the engine's kid check reads its ground from them).
	 */
	ops?(e: TownElement, t: Town, style: TownStyle, ctx: { world: WorldView; own: Ownership; blasting: boolean }): Op[] | null;
	/** Before the element at `at` starts (still to do): may insert elements there (a city's paths to Noah's builds). */
	extras?(t: Town, at: number, ctx: ExtrasCtx): void;
	/** Before the building at `at` starts: may move another building (and its streets) to `at` (Smart City asks Jev). */
	order?(t: Town, at: number, ctx: OrderCtx): Promise<void>;
	/**
	 * Only for a bot with `anchor: 'end'`: where its search starts, from the world's geotags (awaits their join). Null: the
	 * engine's own anchor (the nearest kid, else the spawn).
	 */
	anchor?(ctx: AnchorCtx): Promise<Col | null>;
	/** Once, when every element is done or abandoned and before the district is marked done: check the work, record failures (`ctx.backoff`). */
	finish?(t: Town, ctx: FinishCtx): void;
	/** Geotags for the district (spec docs/geotags.md): which roads, crossings, road ends and doors it has. */
	tags?: PlannerTags;
}

/** A fresh element. */
export function element(id: string, kind: string, label: string, extra: Partial<TownElement>): TownElement {
	return { id, kind, label, status: 'todo', next: 0, placed: 0, cleared: 0, skipped: 0, ...extra };
}
