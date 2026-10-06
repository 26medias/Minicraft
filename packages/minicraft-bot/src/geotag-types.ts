/**
 * Builders for the standard geotag types (geotags spec §3.8) and the road-end convention (§3.7). The server
 * checks only "a JSON object, at most 4 KiB"; these check the required fields, so bots written by different
 * people agree. Pure: no engine imports. A bad argument throws `RangeError` (a programming error).
 */
import type { GeoTag } from '../../../src/net/protocol';
import { boxError, type GeoBox } from '../../../src/net/geotag-box';
import type { TagInput } from './geotag-wire';
import type { GeotagView } from './geotags';

export type Dir = 'n' | 's' | 'e' | 'w';

/** What every builder takes besides its own fields. `data` is merged under the required fields (they win). */
export type TagBase = {
	box: GeoBox;
	key?: string;
	label?: string;
	visible?: boolean;
	data?: Record<string, unknown>;
};

const DIRS: readonly string[] = ['n', 's', 'e', 'w'];
const KEY_RE = /^[A-Za-z0-9._/:-]{1,64}$/;
const LABEL_RE = /^[\p{L}\p{N} .,:;'#()/&+-]*$/u;
/** The server rechecks `y` against the world's height; builders only need "a sane integer". */
const BUILDER_HEIGHT = 65_536;
const MAX_DATA_BYTES = 4096;

function fail(fn: string, field: string, why: string): never {
	throw new RangeError(`${fn}: ${field} ${why}`);
}

function id(fn: string, field: string, v: unknown): string | number {
	if ((typeof v === 'string' && v.length > 0) || (typeof v === 'number' && Number.isFinite(v))) return v;
	return fail(fn, field, `must be a non-empty string or a finite number, got ${String(v)}`);
}

function dir(fn: string, field: string, v: unknown): Dir {
	if (typeof v === 'string' && DIRS.includes(v)) return v as Dir;
	return fail(fn, field, `must be one of n, s, e, w, got ${String(v)}`);
}

function cell(fn: string, field: string, v: unknown): [number, number, number] {
	if (Array.isArray(v) && v.length === 3 && v.every((n) => Number.isInteger(n))) return [v[0], v[1], v[2]];
	return fail(fn, field, `must be [x, y, z] of three integers, got ${JSON.stringify(v)}`);
}

function build(fn: string, type: string, base: TagBase, required: Record<string, unknown>): TagInput {
	const err = boxError(base.box, BUILDER_HEIGHT);
	if (err !== null) fail(fn, 'box', `is not a valid box (${err}): ${JSON.stringify(base.box)}`);
	if (base.key !== undefined && !KEY_RE.test(base.key)) fail(fn, 'key', 'must match [A-Za-z0-9._/:-]{1,64}');
	if (base.label !== undefined && ([...base.label].length > 32 || !LABEL_RE.test(base.label))) {
		fail(fn, 'label', "must be at most 32 characters from letters, digits, space and . , : ; ' # ( ) / & + -");
	}
	const data = { ...base.data, ...required };
	if (new TextEncoder().encode(JSON.stringify(data)).length > MAX_DATA_BYTES) fail(fn, 'data', `is over ${MAX_DATA_BYTES} bytes`);
	const out: TagInput = { type, box: base.box, data };
	if (base.key !== undefined) out.key = base.key;
	if (base.label !== undefined) out.label = base.label;
	if (base.visible !== undefined) out.visible = base.visible;
	return out;
}

/** One straight road segment. `segment` is the producer's segment id, `half` the half-width in blocks. */
export function roadTag(o: TagBase & { segment: string | number; dir: Dir; half: number }): TagInput {
	const fn = 'roadTag';
	if (!(typeof o.half === 'number' && Number.isFinite(o.half) && o.half >= 0)) fail(fn, 'half', `must be a number >= 0, got ${String(o.half)}`);
	return build(fn, 'road', o, { segment: id(fn, 'segment', o.segment), dir: dir(fn, 'dir', o.dir), half: o.half });
}

/** Where roads cross: `segments` are the ids of the segments that meet. */
export function intersectionTag(o: TagBase & { segments: Array<string | number> }): TagInput {
	const fn = 'intersectionTag';
	if (!Array.isArray(o.segments) || o.segments.length === 0) fail(fn, 'segments', 'must be a non-empty array of segment ids');
	return build(fn, 'intersection', o, { segments: o.segments.map((s) => id(fn, 'segments[]', s)) });
}

/** An end of a road. `dir` points outward, `approach` is the cell just past the end, `open` is the tagger's claim (§3.7). */
export function roadEndTag(o: TagBase & { segment: string | number; dir: Dir; approach: [number, number, number]; open: boolean }): TagInput {
	const fn = 'roadEndTag';
	if (typeof o.open !== 'boolean') fail(fn, 'open', `must be a boolean, got ${String(o.open)}`);
	return build(fn, 'road-end', o, { segment: id(fn, 'segment', o.segment), dir: dir(fn, 'dir', o.dir), approach: cell(fn, 'approach', o.approach), open: o.open });
}

/** A building entrance. `approach` is the cell just outside, `building` the producer's building id. */
export function doorTag(o: TagBase & { facing: Dir; approach: [number, number, number]; building: string | number }): TagInput {
	const fn = 'doorTag';
	return build(fn, 'door', o, { facing: dir(fn, 'facing', o.facing), approach: cell(fn, 'approach', o.approach), building: id(fn, 'building', o.building) });
}

/** "These are connected": `refs` are the tag ids it joins (for example a road end and a door). */
export function linkTag(o: TagBase & { refs: number[] }): TagInput {
	const fn = 'linkTag';
	if (!Array.isArray(o.refs) || o.refs.length === 0 || !o.refs.every((r) => Number.isInteger(r) && r > 0)) {
		fail(fn, 'refs', `must be a non-empty array of positive tag ids, got ${JSON.stringify(o.refs)}`);
	}
	return build(fn, 'link', o, { refs: [...o.refs] });
}

/**
 * A road end is open iff it is a `road-end`, its tagger left `data.open === true`, and no `link` tag references it
 * (spec §3.7). Reads `world.geotags`, so `await world.geotags.ready` first.
 */
export function isOpenRoadEnd(world: { geotags: Pick<GeotagView, 'referencing'> }, tag: GeoTag): boolean {
	if (tag.type !== 'road-end' || tag.data?.open !== true) return false;
	return world.geotags.referencing(tag.id).every((t) => t.type !== 'link');
}
