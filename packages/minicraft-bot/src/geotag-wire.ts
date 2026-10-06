/** What a bot passes to write a tag, and the frame the SDK builds from it (geotags spec §3.5). Pure. */
import type { GeoTag } from '../../../src/net/protocol';
import type { GeoBox } from '../../../src/net/geotag-box';
import type { TagError } from './errors';

/** A tag to create (or replace, when it has a `key` the tagger already used). Omitted fields take the server defaults. */
export type TagInput = {
	/** `[a-z0-9-]{1,24}`; see the standard types in docs/geotags.md. */
	type: string;
	/** `[A-Za-z0-9._/:-]{1,64}`, unique per tagger per world: makes create idempotent, so a retry cannot duplicate. */
	key?: string;
	/** Inclusive integer bounds `[x0, y0, z0, x1, y1, z1]`; `x0 > x1` is a box across the east–west seam. */
	box: GeoBox;
	/** Drawn on the maps for players. Default false. */
	visible?: boolean;
	/** At most 32 characters from letters, digits, space and `. , : ; ' # ( ) / & + -`. */
	label?: string;
	/** A JSON object, at most 4 KiB compacted. Default `{}`. */
	data?: Record<string, unknown>;
};

/** One item's outcome from `tagMany`. */
export type TagResult = { ok: true; tag: GeoTag } | { ok: false; err: TagError };

/** The `tag-set` frame (without `rid`) for an input: only the fields the caller gave, so a total replace means "defaults". */
export function tagSetBody(input: TagInput, extra: { id?: number; expectRev?: number } = {}): Record<string, unknown> {
	const body: Record<string, unknown> = { t: 'tag-set' };
	if (extra.id !== undefined) body.id = extra.id;
	body.type = input.type;
	if (input.key) body.key = input.key;
	body.box = input.box;
	if (input.visible !== undefined) body.visible = input.visible;
	if (input.label) body.label = input.label;
	if (input.data !== undefined) body.data = input.data;
	if (extra.expectRev !== undefined) body.expectRev = extra.expectRev;
	return body;
}
