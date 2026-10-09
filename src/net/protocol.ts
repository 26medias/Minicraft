/**
 * Multiplayer wire protocol (spec §5). The message types mirror the Go structs in
 * `server/internal/proto/proto.go` field for field; `src/net/protocol.test.ts` checks them
 * against the Go golden files `server/internal/proto/testdata/msg-*.json`.
 */
import type { PlayerSave } from '../persistence/adapter';
import type { Face } from '../data/blocks.data';
import type { GeoBox } from './geotag-box';

/** Protocol version sent in `hello`. The server accepts [1, 1]. */
export const PROTO = 1;

/**
 * The client build version, sent as `hello.ver`. Missing counts as 0 on the server; negative is
 * clamped to 0. Bump this and the server's `MC_MIN_CLIENT` together to force stale clients to
 * update (spec §4, §8).
 */
export const CLIENT_VERSION = 3;

/** Ops per `edit` message. */
export const MAX_OPS_PER_EDIT = 2000;

/** Spec §5: `pos` at most 10 times a second. The pose interval; the game and the bot SDK share it. */
export const POS_EVERY_MS = 100;

/** WebSocket close and `error` codes (spec §5). */
export const CLOSE = {
	/** A newer connection from this browser took over. No reconnect. */
	replaced: 4001,
	/** The server's send queue filled up. Reconnect. */
	slow: 4002,
	/** The server rejected a batch. Reconnect; two in a row → the `proto` screen. */
	resync: 4003,
	/** Proto version out of range. */
	proto: 4004,
	/** Generator version not supported. */
	genUnsupported: 4005,
	/** The world doesn't exist. */
	unknownWorld: 4006,
	/** Wrong token. */
	badToken: 4007,
	/** The name failed the name rule. */
	badName: 4008,
	/** The name is online from another browser. */
	nameTaken: 4009,
} as const;

export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

/**
 * One cell write: x, y, z, id, fluid, color.
 * - `fluid` is the raw `Chunk.fluidMeta`: 0 = none or source, `0x80 | d` = flow at distance d.
 * - `color` is packed by {@link colorToInt}: 0 = no colour.
 */
export type Op = [x: number, y: number, z: number, id: number, fluid: number, color: number];

/** The per-player state the server stores opaquely: `{inventory, tools, hotbar, selected}`. */
export type ExtrasData = Partial<Pick<PlayerSave, 'inventory' | 'tools' | 'hotbar' | 'selected'>>;

export type FxKind = 'prime' | 'boom' | 'firework' | 'mine' | 'mine-stop';
export type SpawnMode = 'first' | 'return' | 'near';

// ── client → server ──

export type Hello = {
	t: 'hello';
	world: string;
	name: string;
	skin: string;
	bid: string;
	proto: number;
	gen: number;
	resume: boolean;
	/** The client build version ({@link CLIENT_VERSION}). */
	ver: number;
	/** Only `true` marks a bot; the game never sends this field. */
	bot?: boolean;
	/** Only `true`: opts in to geotags (`welcome.tags`, the tag frames). An older server ignores it. */
	tags?: boolean;
};

export type Pos = { t: 'pos'; x: number; y: number; z: number; yaw: number; pitch: number };

/** Sent both ways (spec §3.1). */
export type Ping = { t: 'ping' };

/** A client batch (≤ 2,000 ops; `cid` increases per connection). */
export type EditMsg = { t: 'edit'; cid: number; ops: Op[] };

/**
 * Cosmetic. `by` is set by the server when it relays. `tier` is the block id of the explosive for
 * `prime` (the receiver reads its fuse) and `boom` (its break particles); the server relays it as
 * an opaque int. Absent or unknown falls back to plain TNT. `mine` (a player started mining the block at
 * x,y,z) carries the block's id in `tier` and the full mining time in ms in `dur`; `mine-stop` ends it early.
 * `tool` (the miner's pickaxe tier) and `face` (the aimed face) are only sent with a multi-block `tool`,
 * so a friend can crack the whole area; both optional, so an old client/server drops them and the
 * receiver falls back to a single crack on x,y,z. The server strips an unrecognised `face` (and its `tool`).
 */
export type FxMsg = { t: 'fx'; kind: FxKind; x: number; y: number; z: number; tier?: number; dur?: number; by?: number; tool?: number; face?: Face };

export type ExtrasMsg = { t: 'extras'; data: ExtrasData };

/** The sender's play-time countdown (spec §7.4). `by` is set by the server when it relays. */
export type LeavingMsg = { t: 'leaving'; secondsLeft: number; by?: number };

/**
 * WebRTC signalling between two players (docs/voice.md). The client sets `to`; the server relays it
 * to that player only, with `by` set and `to` removed. `data` is opaque to the server: an offer or
 * answer is `{sid, sdp}`, an ICE candidate `{sid, c}`, a `req` has none.
 */
export type VoiceKind = 'req' | 'offer' | 'answer' | 'ice';
export type VoiceMsg = { t: 'voice'; to?: number; by?: number; kind: VoiceKind; data?: unknown };

/**
 * A player's voice state. `ready`: voice is turned on in their game menu (they hear the others and
 * take part in the WebRTC mesh). `on`: they stream their microphone (the V key); `on` implies
 * `ready`. `by` is set by the server when it relays.
 */
export type VstateMsg = { t: 'vstate'; on: boolean; ready: boolean; by?: number };

/** One geotag as it travels (geotags spec §3.1). `data` is always an object (`{}` when empty). */
export type GeoTag = {
	id: number;
	type: string;
	key: string;
	box: GeoBox;
	visible: boolean;
	label: string;
	/** The tagger's NameKey. */
	tagger: string;
	/** The tagger's display name. */
	by: string;
	rev: number;
	/** Unix ms. */
	created: number;
	updated: number;
	data: Record<string, unknown>;
};

/** Every `err` of a `tag-ack` (spec §3.5). The bot SDK adds `unsupported`, `timeout` and `closed` on its own. */
export const TAG_ERR_CODES = [
	'denied',
	'not-yours',
	'no-such-tag',
	'bad-msg',
	'bad-box',
	'bad-type',
	'bad-key',
	'bad-label',
	'bad-data',
	'too-big',
	'full',
	'stale',
] as const;
export type TagErrCode = (typeof TAG_ERR_CODES)[number];

/**
 * Creates or replaces a geotag (bot clients that sent `hello.tags` only). `rid` (> 0) is echoed in
 * the `tag-ack`. Without `id`, a `key` the sender already has replaces that tag, so a retry never
 * duplicates. A replace is total: an omitted `visible` is false, an omitted `data` is `{}`.
 * `expectRev` fails the replace with `stale` unless the stored `rev` equals it.
 */
export type TagSetMsg = {
	t: 'tag-set';
	rid: number;
	id?: number;
	type: string;
	key?: string;
	box: GeoBox;
	visible?: boolean;
	label?: string;
	data?: Record<string, unknown>;
	expectRev?: number;
};

/** Removes the sender's own tag. */
export type TagRmMsg = { t: 'tag-rm'; rid: number; id: number };

// ── server → client ──

export type WorldInfo = {
	uuid: string;
	name: string;
	seed: number;
	gen: number;
	height: number;
	mustMine: boolean;
};

/** `target` is the player id for `near`. */
export type Spawn = {
	mode: SpawnMode;
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	target?: number;
};

export type PlayerInfo = {
	id: number;
	name: string;
	skin: string;
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	/** False for a player who joined but has not sent `pos` yet: x..pitch are then meaningless. */
	hasPos: boolean;
	/** Only `true` marks a bot. */
	bot?: boolean;
	/** Only `true`: the player streams their microphone. */
	voice?: boolean;
	/** Only `true`: the player has voice turned on in their game menu. */
	voiceReady?: boolean;
};

/** A welcome player's pose, or null when they have none yet (their first tick places them). */
export function welcomePose(p: PlayerInfo): { x: number; y: number; z: number; yaw: number; pitch: number } | null {
	return p.hasPos ? { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch } : null;
}

/** Followed by one binary snapshot frame as of `seq` (see `snapshot.ts`). */
export type Welcome = {
	t: 'welcome';
	you: number;
	world: WorldInfo;
	spawn: Spawn;
	extras: ExtrasData;
	players: PlayerInfo[];
	seq: number;
	catalogMax: number;
	/** The geotag limits: present only when the hello had `tags: true` and the server supports tags. */
	tags?: TagLimits;
	/** Every kingdom of the world (kingdoms spec §5). Absent from an old server: then there is no treasure and no kingdom UI. */
	kingdoms?: Kingdom[];
	/** The receiver's own NameKey, which matches its kingdom's `owner`. Absent from an old server. */
	youKey?: string;
};

/** `welcome.tags`: the server's geotag limits (spec §3.3). */
export type TagLimits = {
	maxPerWorld: number;
	maxPerTagger: number;
	maxData: number;
	maxBytesWorld: number;
	maxBytesTagger: number;
};

/** A server-ordered edit, sent to everyone, author included. */
export type EditOut = { t: 'edit'; seq: number; by: number; cid?: number; ops: Op[] };

/** One pose: [id, x, y, z, yaw, pitch]. */
export type Pose = [id: number, x: number, y: number, z: number, yaw: number, pitch: number];

/** Every 100 ms; excludes the recipient's own pose. */
export type Tick = { t: 'tick'; poses: Pose[] };

export type Join = { t: 'join'; id: number; name: string; skin: string; bot?: boolean };
export type Left = { t: 'left'; id: number };

/** Followed by a close with the same code. `min` (the server's minimum client version) is only sent with the "outdated" refusal. */
export type ErrorMsg = { t: 'error'; code: number; message: string; min?: number };

/** The reply to every `tag-set` / `tag-rm`: on success `tag` is the stored tag, else `err` says why. */
export type TagAckMsg = { t: 'tag-ack'; rid: number; ok: boolean; tag?: GeoTag; err?: TagErrCode };

/** One page of the join's full tag list (sent inside the join, ≤ 128 KiB); `tags` is `[]`, never null. */
export type TagsMsg = { t: 'tags'; tags: GeoTag[]; last: boolean };

/** An upsert of one tag. */
export type TagMsg = { t: 'tag'; tag: GeoTag };

/** A tag removed (or no longer visible to this client). */
export type TagGoneMsg = { t: 'tag-gone'; id: number };

/**
 * One kingdom (kingdoms spec §4.2): the 31³ box a treasure block claims. `owner` is the owner's NameKey; `name` and
 * `skin` are the owner's display name and skin when it was placed. x, y, z is the treasure cell; `box` is
 * `kingdomBox` of it (x0 > x1 across the seam). `created` is unix ms.
 */
export type Kingdom = { owner: string; name: string; skin: string; x: number; y: number; z: number; box: GeoBox; created: number };

/** A kingdom made (or moved), sent to everyone before the `edit` that placed its treasure. */
export type KingdomMsg = { t: 'kingdom'; kingdom: Kingdom };

/** A kingdom ended (its treasure cell changed), sent to everyone before the `edit` that changed it. */
export type KingdomGoneMsg = { t: 'kingdom-gone'; owner: string };

/** The cells of a batch's denied ops, to its sender only (`cid` is the batch's). Never closes the connection. */
export type DenyMsg = { t: 'deny'; cid: number; cells: Array<[number, number, number]> };

export type ClientMsg = Hello | Pos | Ping | EditMsg | FxMsg | ExtrasMsg | LeavingMsg | VoiceMsg | VstateMsg | TagSetMsg | TagRmMsg;
export type ServerMsg =
	| Welcome
	| EditOut
	| Tick
	| Join
	| Left
	| FxMsg
	| LeavingMsg
	| VoiceMsg
	| VstateMsg
	| Ping
	| ErrorMsg
	| TagAckMsg
	| TagsMsg
	| TagMsg
	| TagGoneMsg
	| KingdomMsg
	| KingdomGoneMsg
	| DenyMsg;

/** `true` only when A and B are the same union. */
type SameUnion<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** Every client → server `t`, at run time. `src/net/protocol-docs.test.ts` checks the docs table against it. */
export const CLIENT_MSG_TYPES = ['hello', 'pos', 'ping', 'edit', 'fx', 'extras', 'leaving', 'voice', 'vstate', 'tag-set', 'tag-rm'] as const;
/** Every server → client `t` (the binary snapshot frame has none). */
export const SERVER_MSG_TYPES = [
	'welcome',
	'edit',
	'tick',
	'join',
	'left',
	'fx',
	'leaving',
	'voice',
	'vstate',
	'ping',
	'error',
	'tag-ack',
	'tags',
	'tag',
	'tag-gone',
	'kingdom',
	'kingdom-gone',
	'deny',
] as const;

/** Compile-time proof that the two lists above name exactly the `t` of each union. */
export const MSG_TYPES_MATCH: [
	SameUnion<(typeof CLIENT_MSG_TYPES)[number], ClientMsg['t']>,
	SameUnion<(typeof SERVER_MSG_TYPES)[number], ServerMsg['t']>,
] = [true, true];

// ── HTTP ──

export type OnlinePlayer = { name: string; skin: string };

/** One row of `GET /worlds`. */
export type WorldListing = {
	uuid: string;
	name: string;
	mustMine: boolean;
	createdAt: number;
	online: OnlinePlayer[];
};

// ── packing ──

const COLOR_FLAG = 0x1000000;
const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** `#RRGGBB` → `0x1000000 | rgb`, so black is `0x1000000` and 0 stays "no colour". */
export function colorToInt(hex: string): number {
	if (!HEX6.test(hex)) throw new Error(`colorToInt: not a #RRGGBB colour: ${JSON.stringify(hex)}`);
	return COLOR_FLAG | parseInt(hex.slice(1), 16);
}

/** The inverse of {@link colorToInt}: `#RRGGBB` uppercase, or null for 0 (no colour). */
export function intToColor(n: number): string | null {
	if (n === 0) return null;
	return '#' + (n & 0xffffff).toString(16).toUpperCase().padStart(6, '0');
}
