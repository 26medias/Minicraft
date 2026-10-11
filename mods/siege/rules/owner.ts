/**
 * Who a siege serves (spec C section 9, C29 and C30). In solo the owner is the one player, id 0, and every key of the pack keeps the
 * name it had in spec B (`gate0`, `treasure`, `gate:0`, `path:0:walker`): the solo sim and the saves do not change. In multiplayer
 * every key that is shared by the whole world carries the owner's tag, so two sieges never overwrite each other:
 *
 *   navigator  `gate:<tag>:<n>`, `path:<tag>:<gate>:<kind>`      crack group  `treasure:<tag>`
 *   markers    `treasure:<tag>`, `gate:<tag>:<n>`
 *
 * The tag is the player's NameKey when that is plain lower-case ASCII letters and digits. A NameKey may hold spaces and any letter
 * (`[\p{L}\p{N} ]{1,16}`), and the Mod API refuses a marker or crack key outside `[A-Za-z0-9_:.-]`, so any other key becomes `_` and
 * 16 hex digits of two hashes of it (no plain tag starts with `_`, so the two forms never meet).
 *
 * Rules code: pure, no clock, no engine import. The kingdom box maths is a copy of `boxContains` (rules code may not import `src/net`).
 */
import type { ZoneInfo } from '../../../src/mods/types';

export type Owner = {
	/** The roster id (solo: 0). */
	id: number;
	/** The NameKey ('' in solo). */
	key: string;
	/** The name the player typed (at most 16 characters). */
	name: string;
	/** '' in solo (the keys of spec B), else the key-safe tag of the NameKey. */
	tag: string;
};

export const SOLO_OWNER: Owner = { id: 0, key: '', name: '', tag: '' };

const PLAIN_TAG = /^[a-z0-9]{1,24}$/;

/** FNV-1a over the UTF-16 units of `s`, from the offset `seed`. */
function fnv(s: string, seed: number, prime: number): number {
	let h = seed >>> 0;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, prime);
	}
	return h >>> 0;
}

/** A 32-bit hash of a player key. */
export function hashKey(key: string): number {
	return fnv(key, 0x811c9dc5, 0x01000193);
}

const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');

/** The tag of a NameKey (see the header). */
export function ownerTag(key: string): string {
	if (PLAIN_TAG.test(key)) return key;
	return `_${hex8(hashKey(key))}${hex8(fnv(key, 0x9e3779b9, 0x85ebca6b))}`;
}

/** The owner a player record stands for. Id 0 is solo: no tag, so every key keeps its spec B name. */
export function makeOwner(p: { id: number; key: string; name: string }): Owner {
	return p.id === 0 ? SOLO_OWNER : { id: p.id, key: p.key, name: p.name, tag: ownerTag(p.key) };
}

/** The seed of a siege's waves from the world's base draw and the player's key (the same player gets the same seed whoever joined first). */
export function seedFor(base: number, key: string): number {
	let h = (base ^ hashKey(key)) >>> 0;
	h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
	h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
	return (h ^ (h >>> 16)) >>> 0;
}

// ---- the keys ----

const part = (tag: string): string => (tag === '' ? '' : `${tag}:`);
/** The navigator key of a gate-site search. */
export const gateSearchKey = (tag: string, n: number): string => `gate:${part(tag)}${n}`;
/** The first part of the navigator key of a mob path (the kind and a start cell follow). */
export const pathKeyHead = (tag: string, gate: number): string => `path:${part(tag)}${gate}`;
/** The crack group of the treasure under attack (the host prefixes `mod:<pack>:`). */
export const crackKey = (tag: string): string => (tag === '' ? 'treasure' : `treasure:${tag}`);
export const treasureMarkerKey = (tag: string): string => (tag === '' ? 'treasure' : `treasure:${tag}`);
export const gateMarkerKey = (tag: string, n: number): string => (tag === '' ? `gate${n}` : `gate:${tag}:${n}`);

// ---- kingdoms ----

const SIZE = 512;
export type Box = ZoneInfo['box'];

/**
 * Is the block (x, y, z) inside the kingdom box grown by `margin` blocks on every side? `x` is canonical. A seam box (`x0 > x1`) covers
 * x0..511 and 0..x1, and so does its grown copy.
 */
export function inBox(box: Box, x: number, y: number, z: number, margin = 0): boolean {
	if (y < box[1] - margin || y > box[4] + margin || z < box[2] - margin || z > box[5] + margin) return false;
	const span = ((box[3] - box[0] + SIZE) % SIZE) + 1;
	return (((x - (box[0] - margin)) % SIZE) + SIZE) % SIZE < span + 2 * margin;
}
