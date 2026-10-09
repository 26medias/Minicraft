/**
 * The one place the game measures a mod's storage and checks a key (ruling A6). `api/` deploys alone and cannot import
 * `src/`, so it has its own copy of both rules; `storage-size.vectors.json` is read by both tests so they cannot drift.
 */

/** At most 64 KiB per mod per world. */
export const MOD_STORAGE_MAX_BYTES = 65536;

const KEY_PATTERN = /^[A-Za-z0-9_:.-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** UTF-8 byte length of `JSON.stringify(record)`. A lone surrogate is written escaped by JSON.stringify, so it counts as six bytes. */
export function storageBytes(record: unknown): number {
	return new TextEncoder().encode(JSON.stringify(record)).length;
}

/** `^[A-Za-z0-9_:.-]{1,64}$`, minus the three names that reach Object.prototype. */
export function validStorageKey(key: string): boolean {
	return KEY_PATTERN.test(key) && !FORBIDDEN_KEYS.has(key);
}
