/**
 * Whatever a local save holds under `mods`, turned into a record `ModsStore` can take (final review, item 8). The companion of
 * resolvePlayerExtras: a malformed record (`{}`, a `storage` that is null, a value that is not a record) loads with what is valid
 * instead of throwing and stopping the world from opening. A valid record comes back equal in value (a copy).
 *
 * - `enabled`: pack names matching ^[a-z0-9_-]{1,32}$, de-duplicated in order, at most 32. Not checked against the build: the host intersects.
 * - `storage`: pack name -> record of keys that pass `validStorageKey`; a value that is not a record, and a bad key, are dropped.
 */
import { validStorageKey } from './storage-size';

export type ModsRecord = { enabled: string[]; storage: Record<string, Record<string, unknown>> };

export const MODS_ENABLED_MAX = 32;
const PACK_NAME = /^[a-z0-9_-]{1,32}$/;
const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const validPackName = (name: unknown): name is string => typeof name === 'string' && PACK_NAME.test(name) && !FORBIDDEN_NAMES.has(name);

/** `undefined` when `raw` is undefined or not an object. */
export function resolveMods(raw: unknown): ModsRecord | undefined {
	if (!isRecord(raw)) return undefined;
	const enabled = new Set<string>();
	if (Array.isArray(raw.enabled)) {
		for (const name of raw.enabled) {
			if (enabled.size >= MODS_ENABLED_MAX) break;
			if (validPackName(name)) enabled.add(name);
		}
	}
	const storage: [string, Record<string, unknown>][] = [];
	if (isRecord(raw.storage)) {
		for (const [pack, rec] of Object.entries(raw.storage)) {
			if (!validPackName(pack) || !isRecord(rec)) continue;
			// Object.fromEntries makes own data properties, so a "__proto__" key can never reach the prototype.
			storage.push([pack, Object.fromEntries(Object.entries(rec).filter(([key]) => validStorageKey(key)).map(([key, value]) => [key, structuredClone(value)]))]);
		}
	}
	return { enabled: [...enabled], storage: Object.fromEntries(storage) };
}
