/**
 * The TS side of the wire field lists, checked against the Go reflection golden file
 * `server/internal/proto/testdata/fields.json` (by `protocol.test.ts`) and against
 * `docs/protocol.md` (by `protocol-docs.test.ts`), spec §7.
 *
 * Keyed exactly like `fields.json`: golden message names, with `edit` (client → server) distinct
 * from `edit-out` (server → client, the same "t" but a different Go/TS type), and nested structs
 * keyed by path (`welcome.world`, `welcome.spawn`, `welcome.players`, `worlds-row.online`, `welcome.kingdoms`).
 *
 * `fields<T>()(...)` only compiles when the argument list names every key of `T` and no other, so
 * this file cannot drift from the TS types it lists — the two test files read `WIRE_FIELDS`
 * instead of keeping their own copies.
 */
import type {
	DenyMsg,
	EditMsg,
	EditOut,
	ErrorMsg,
	ExtrasMsg,
	FxMsg,
	GeoTag,
	Hello,
	Join,
	Kingdom,
	KingdomGoneMsg,
	KingdomMsg,
	Left,
	LeavingMsg,
	ModAckMsg,
	ModHostMsg,
	ModLoseMsg,
	ModMsg,
	ModResetMsg,
	ModSetMsg,
	ModStoreMsg,
	ModsMsg,
	ModUpMsg,
	OnlinePlayer,
	Ping,
	PlayerInfo,
	Pos,
	Spawn,
	TagAckMsg,
	TagGoneMsg,
	TagLimits,
	TagMsg,
	TagRmMsg,
	TagSetMsg,
	TagsMsg,
	Tick,
	VoiceMsg,
	VstateMsg,
	Welcome,
	WorldInfo,
	WorldListing,
} from './protocol';

function fields<T>() {
	return <const K extends readonly (keyof T & string)[]>(
		...keys: K & ([Exclude<keyof T, K[number]>] extends [never] ? unknown : { missing: Exclude<keyof T, K[number]> })
	): readonly string[] => keys;
}

/** The fields of a tag, shared by the three messages that nest one. */
const GEO_TAG = fields<GeoTag>()('id', 'type', 'key', 'box', 'visible', 'label', 'tagger', 'by', 'rev', 'created', 'updated', 'data');
/** The fields of a kingdom, shared by `welcome.kingdoms` and `kingdom`. */
const KINGDOM = fields<Kingdom>()('owner', 'name', 'skin', 'x', 'y', 'z', 'box', 'created');

export const WIRE_FIELDS: Record<string, readonly string[]> = {
	hello: fields<Hello>()('t', 'world', 'name', 'skin', 'bid', 'proto', 'gen', 'resume', 'ver', 'bot', 'tags', 'mod'),
	pos: fields<Pos>()('t', 'x', 'y', 'z', 'yaw', 'pitch'),
	ping: fields<Ping>()('t'),
	edit: fields<EditMsg>()('t', 'cid', 'ops'),
	fx: fields<FxMsg>()('t', 'kind', 'x', 'y', 'z', 'tier', 'dur', 'by', 'tool', 'face'),
	extras: fields<ExtrasMsg>()('t', 'data'),
	leaving: fields<LeavingMsg>()('t', 'secondsLeft', 'by'),
	voice: fields<VoiceMsg>()('t', 'to', 'by', 'kind', 'data'),
	vstate: fields<VstateMsg>()('t', 'on', 'ready', 'by'),
	welcome: fields<Welcome>()('t', 'you', 'world', 'spawn', 'extras', 'players', 'seq', 'catalogMax', 'tags', 'kingdoms', 'youKey', 'mods', 'hosts'),
	'edit-out': fields<EditOut>()('t', 'seq', 'by', 'cid', 'ops'),
	tick: fields<Tick>()('t', 'poses'),
	join: fields<Join>()('t', 'id', 'name', 'skin', 'bot', 'key'),
	left: fields<Left>()('t', 'id'),
	error: fields<ErrorMsg>()('t', 'code', 'message', 'min'),
	'tag-set': fields<TagSetMsg>()('t', 'rid', 'id', 'type', 'key', 'box', 'visible', 'label', 'data', 'expectRev'),
	'tag-rm': fields<TagRmMsg>()('t', 'rid', 'id'),
	'tag-ack': fields<TagAckMsg>()('t', 'rid', 'ok', 'tag', 'err'),
	tags: fields<TagsMsg>()('t', 'tags', 'last'),
	tag: fields<TagMsg>()('t', 'tag'),
	'tag-gone': fields<TagGoneMsg>()('t', 'id'),
	kingdom: fields<KingdomMsg>()('t', 'kingdom'),
	'kingdom-gone': fields<KingdomGoneMsg>()('t', 'owner'),
	deny: fields<DenyMsg>()('t', 'cid', 'cells'),
	'mod-up': fields<ModUpMsg>()('t', 'mod', 'kind', 'data', 'by'),
	'mod-set': fields<ModSetMsg>()('t', 'mod', 'scope', 'key', 'value', 'rid'),
	'mod-lose': fields<ModLoseMsg>()('t', 'rid', 'owner', 'cells', 'note'),
	mod: fields<ModMsg>()('t', 'mod', 'n', 'to', 'ev'),
	mods: fields<ModsMsg>()('t', 'mods'),
	'mod-host': fields<ModHostMsg>()('t', 'mod', 'up'),
	'mod-reset': fields<ModResetMsg>()('t', 'mod'),
	'mod-store': fields<ModStoreMsg>()('t', 'mod', 'scope', 'data'),
	'mod-ack': fields<ModAckMsg>()('t', 'rid', 'ok', 'err'),
	'worlds-row': fields<WorldListing>()('uuid', 'name', 'mustMine', 'createdAt', 'online', 'mods'),
	'welcome.world': fields<WorldInfo>()('uuid', 'name', 'seed', 'gen', 'height', 'mustMine'),
	'welcome.spawn': fields<Spawn>()('mode', 'x', 'y', 'z', 'yaw', 'pitch', 'target'),
	'welcome.players': fields<PlayerInfo>()('id', 'name', 'skin', 'x', 'y', 'z', 'yaw', 'pitch', 'hasPos', 'bot', 'voice', 'voiceReady', 'key'),
	'worlds-row.online': fields<OnlinePlayer>()('name', 'skin'),
	'welcome.tags': fields<TagLimits>()('maxPerWorld', 'maxPerTagger', 'maxData', 'maxBytesWorld', 'maxBytesTagger'),
	'tag-ack.tag': GEO_TAG,
	'tags.tags': GEO_TAG,
	'tag.tag': GEO_TAG,
	'welcome.kingdoms': KINGDOM,
	'kingdom.kingdom': KINGDOM,
};
