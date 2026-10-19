import { z } from 'zod';

const int = z.number().int();

export const WORLD_ID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const WORLD_CHUNKS_X = 32;
export const WORLD_CHUNKS_Z = 32;
export const MAX_CHUNKS = WORLD_CHUNKS_X * WORLD_CHUNKS_Z;

// Crafting fields (crafting spec §10). Loose bounds on purpose: a later pickaxe
// tier or a few hundred more blocks must not need an API redeploy.
export const MAX_INVENTORY_KEYS = 2000;
export const MAX_TOOL_TIER = 15;
export const MAX_OWNED_TOOLS = 16;

export const inventorySchema = z
	.record(z.string(), int.nonnegative())
	.refine((r) => Object.keys(r).length <= MAX_INVENTORY_KEYS, {
		message: `inventory has more than ${MAX_INVENTORY_KEYS} keys`,
	});

export const toolsSchema = z.object({
	owned: z.array(int.min(0).max(MAX_TOOL_TIER)).max(MAX_OWNED_TOOLS),
	equipped: int.min(0).max(MAX_TOOL_TIER),
});

// Mod system fields (spec §6). Optional on both wire versions: an old bundle sends none of them.
export const MAX_RESEARCH_IDS = 512;
export const MAX_RESEARCH_ID_LENGTH = 64;
export const MAX_MOD_PACKS = 32;
/** The game's cap (ruling A6): the UTF-8 byte length of JSON.stringify(storage[pack]). */
export const MOD_STORAGE_MAX_BYTES = 65536;

/** Pack names, as `PACK_NAME_PATTERN` in src/mods/types.ts. */
const PACK_NAME_RE = /^[a-z0-9_-]{1,32}$/;
/** Storage keys, as `validStorageKey` in src/mods/storage-size.ts (api/ deploys alone and cannot import it); the shared
 *  vectors in src/mods/storage-size.vectors.json keep the two copies equal. */
const STORAGE_KEY_RE = /^[A-Za-z0-9_:.-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const packName = z.string().regex(PACK_NAME_RE);
const storageKey = z.string().refine((k) => STORAGE_KEY_RE.test(k) && !FORBIDDEN_KEYS.has(k), { message: 'bad mod storage key' });

/** UTF-8 byte length of JSON.stringify(record), as `storageBytes` in the game. */
function storageBytes(record: unknown): number {
	return new TextEncoder().encode(JSON.stringify(record)).length;
}

export const researchSchema = z.array(z.string().max(MAX_RESEARCH_ID_LENGTH)).max(MAX_RESEARCH_IDS);

/** Where the solo treasure stands: an xyz, or null for granted-but-not-placed. Absent (undefined) = never granted. */
export const treasureSchema = z.object({ x: int, y: int, z: int }).nullable();

/**
 * Earn fields (earn-every-block spec §5). LOOSE on purpose: a record or a list of anything, at most 32 KiB of JSON. R0 must not freeze
 * the shape of `stats`, `stickers`, `quests` or `earn`: with a field-by-field schema an unknown key inside `stats` was stripped in the
 * review probe. Raising the cap later needs an API deploy.
 */
export const EARN_FIELD_MAX_BYTES = 32768;
export const EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;
export const earnFieldSchema = z
	.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])
	.refine((v) => storageBytes(v) <= EARN_FIELD_MAX_BYTES, { message: `an earn field is over ${EARN_FIELD_MAX_BYTES} bytes` });

export const modsSchema = z.object({
	enabled: z.array(packName).max(MAX_MOD_PACKS),
	storage: z
		.record(packName, z.record(storageKey, z.unknown()))
		.refine((s) => Object.keys(s).length <= MAX_MOD_PACKS, { message: `mod storage holds more than ${MAX_MOD_PACKS} packs` })
		.refine((s) => Object.values(s).every((r) => storageBytes(r) <= MOD_STORAGE_MAX_BYTES), {
			message: `a mod's storage is over ${MOD_STORAGE_MAX_BYTES} bytes`,
		}),
});

// Everything both wire versions share. v2 (`worldSaveWireSchema`) is frozen in
// the sense that nothing it accepted may start being refused: it may only grow
// by OPTIONAL fields (the crafting fields below). Anything v3-only goes in the
// v3 object.
const baseShape = {
	id: z.string().regex(WORLD_ID_RE),
	// int32 and MAY BE NEGATIVE: the menu mints seeds with `Number(input) | 0`.
	seed: int,
	name: z.string().min(1).max(64),
	createdAt: int.nonnegative(),
	updatedAt: int.nonnegative(),
	player: z.object({
		// Floats, negatives allowed, deliberately unclamped to world bounds.
		x: z.number(),
		y: z.number(),
		z: z.number(),
		yaw: z.number(),
		pitch: z.number(),
		hotbar: z.array(int).max(64),
		selected: int.nonnegative(),
		// Optional: a save from a bundle older than crafting has neither.
		inventory: inventorySchema.optional(),
		tools: toolsSchema.optional(),
		// Optional: a bundle from before the mod system sends neither.
		research: researchSchema.optional(),
		treasure: treasureSchema.optional(),
		// Optional: a bundle from before the earn rule sends none of them. Loose shapes (see earnFieldSchema).
		stats: earnFieldSchema.optional(),
		stickers: earnFieldSchema.optional(),
		quests: earnFieldSchema.optional(),
		earn: earnFieldSchema.optional(),
	}),
	chunks: z
		.array(
			z.object({
				cx: int.min(0).max(WORLD_CHUNKS_X - 1),
				cz: int.min(0).max(WORLD_CHUNKS_Z - 1),
				blocks: z.string(),
				fluidMeta: z.string().optional(),
			}),
		)
		.max(MAX_CHUNKS),
	lights: z
		.array(
			z.object({
				x: int,
				y: int,
				z: int,
				color: z.string().max(32),
			}),
		)
		.max(4096)
		.optional(),
	lastSyncedGeneration: z.string().nullable().optional(),
	// "Must mine to build". Optional for the same reason; missing means false.
	mustMine: z.boolean().optional(),
	// Which mod packs are on in this world, and their keyed storage. Absent = the world never had a pack on.
	mods: modsSchema.optional(),
};

function noDuplicateChunks(
	w: { chunks: { cx: number; cz: number }[] },
	ctx: z.RefinementCtx,
): void {
	const seen = new Set<string>();
	for (const c of w.chunks) {
		const k = `${c.cx},${c.cz}`;
		if (seen.has(k)) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate chunk ${k}` });
		}
		seen.add(k);
	}
}

export const worldSaveWireSchema = z
	.object({ version: z.literal(2), ...baseShape })
	.superRefine(noDuplicateChunks);

export type WorldSaveWire = z.infer<typeof worldSaveWireSchema>;

// v3 is additive and strict: a stored record's height is authoritative, so an
// unknown or missing key is refused rather than stripped.
export const worldSaveWireSchemaV3 = z
	.object({
		version: z.literal(3),
		height: z.union([z.literal(64), z.literal(256)]),
		genVersion: int.min(1),
		...baseShape,
	})
	.strict()
	.superRefine(noDuplicateChunks);

// NOT an intersection with WorldSaveWire: `version: 2 & 3` is uninhabitable.
export type WorldSaveWireV3 = z.infer<typeof worldSaveWireSchemaV3>;
