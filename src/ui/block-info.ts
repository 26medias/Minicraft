import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import { RECIPES, type Recipe } from '../data/recipes.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RECIPE_ROWS } from '../data/earn/recipes.earn.data';
import { EARN_NEVER_GENERATED, earnCounted } from '../data/earn/rule';
import { WHERE } from '../data/earn/where.data';
import { craftState, haveOf, missingResearch } from '../game/crafting';
import { countOf } from '../game/inventory';
import { researchDef } from '../game/research';
import { KID_MAX_WORDS } from './kid-strings';
import type { PointTarget } from './craft-model';

/**
 * The model of the info bubble (earn world): what a child reads about one block. Pure: no DOM. The data comes from the real tables
 * (`earnCountedNames`, `EARN_RECIPES`, the old `RECIPES`, `WHERE`); every text passes `lintKidString` (a test runs all 380 blocks).
 */

/** What the bubble reads from the game: the counts, the tools and the learned research of the player. */
export type InfoCtx = { inv: Inventory; tools: PlayerTools; research: ReadonlySet<string> };

/** One thing a recipe still needs: `have` and `need` are summed over the accepted blocks of that need; `name` is the first accepted block. */
export type MissingNeed = { name: string; label: string; have: number; need: number };

export type BlockInfo = {
	name: string;
	label: string;
	/** `counted`: needs a count in an earn world. `free`: water and lava. `other`: anything else (no bubble). */
	kind: 'counted' | 'free' | 'other';
	count: number;
	/** `mine`: worldgen writes it. `make`: a recipe makes it. `both`: either. `none`: nothing gives it (the four ores worldgen never writes). `free`: kind is free. */
	source: 'mine' | 'make' | 'both' | 'none' | 'free';
	/** Only for a block worldgen never writes: the block to look for instead (the deepslate kind, or the plain kind). */
	lookFor?: { name: string; label: string };
	/** Where it is found; `trees` for a log or a leaf block. */
	where?: { kind: 'surface' | 'under' | 'deep' | 'trees'; rare: boolean; common: boolean };
	/** Only when a recipe makes the block: the recipe the bubble talks about (the main one, else a backup, else an old core one). */
	craft?: { recipeId: string; state: 'ready' | 'short' | 'locked'; missing: MissingNeed[]; researchId?: string; researchLabel?: string };
};

/** Water and lava are free in every world. */
const FREE: readonly string[] = ['water', 'lava'];

const labelOf = (name: string): string => BLOCK_BY_NAME[name]?.label ?? name;

/** The accepted block a child reads for a need: the first one, but a block worldgen never writes goes last (the same order as the chip pictures). */
export function firstAccepted(anyOf: readonly string[]): string {
	return [...anyOf].sort((a, b) => Number(EARN_NEVER_GENERATED.includes(a)) - Number(EARN_NEVER_GENERATED.includes(b)))[0];
}

const EARN_BY_ID: ReadonlyMap<string, Recipe> = new Map(EARN_RECIPES.map((r) => [r.id, r]));

/** The recipes of a block: its main earn recipe, its backup rows, and an old core recipe. Research and pickaxe recipes are not here. */
function recipesOf(name: string): { main: Recipe | undefined; alt: Recipe | undefined; old: Recipe | undefined } {
	const rows = EARN_RECIPE_ROWS.filter((r) => r.out === name);
	const byId = (id: string | undefined): Recipe | undefined => (id === undefined ? undefined : EARN_BY_ID.get(id));
	return {
		main: byId(rows.find((r) => r.alt !== true)?.id),
		alt: byId(rows.find((r) => r.alt === true)?.id),
		old: RECIPES.find((r) => r.output.kind === 'block' && r.output.name === name),
	};
}

/** The recipe a tap on a chip of this block opens: the main earn recipe, else an old core recipe. A backup row is not "the" way to make it. */
export function mainRecipeOf(name: string): Recipe | undefined {
	const r = recipesOf(name);
	return r.main ?? r.old;
}

function lookFor(name: string): { name: string; label: string } | undefined {
	const other = name.startsWith('deepslate_') ? name.slice('deepslate_'.length) : `deepslate_${name}`;
	return WHERE[other] === undefined ? undefined : { name: other, label: labelOf(other) };
}

export function blockInfo(name: string, ctx: InfoCtx): BlockInfo {
	const label = labelOf(name);
	const count = countOf(ctx.inv, name);
	if (FREE.includes(name)) return { name, label, kind: 'free', count, source: 'free' };
	if (!earnCounted(name)) return { name, label, kind: 'other', count, source: 'none' };

	const mined = WHERE[name] !== undefined;
	const rs = recipesOf(name);
	const recipe = rs.main ?? rs.alt ?? rs.old;
	const info: BlockInfo = { name, label, kind: 'counted', count, source: mined && recipe !== undefined ? 'both' : mined ? 'mine' : recipe !== undefined ? 'make' : 'none' };

	if (EARN_NEVER_GENERATED.includes(name)) info.lookFor = lookFor(name);
	if (mined) {
		const row = WHERE[name];
		info.where = { kind: name.endsWith('_log') || name.endsWith('_leaves') ? 'trees' : row.where, rare: row.rare, common: row.common };
	}
	if (recipe !== undefined) {
		const state = craftState(recipe, ctx.inv, ctx.tools, ctx.research);
		const craft: NonNullable<BlockInfo['craft']> = { recipeId: recipe.id, state: state === 'ready' ? 'ready' : state === 'locked' ? 'locked' : 'short', missing: [] };
		if (state === 'locked') {
			craft.researchId = missingResearch(recipe, ctx.research)[0];
			craft.researchLabel = researchDef(craft.researchId)?.def.label ?? craft.researchId;
		} else if (state === 'short') {
			for (const n of recipe.needs) {
				const have = haveOf(n, ctx.inv);
				if (have < n.count) {
					const first = firstAccepted(n.anyOf);
					craft.missing.push({ name: first, label: labelOf(first), have, need: n.count });
				}
			}
		}
		info.craft = craft;
	}
	return info;
}

/**
 * Where a tap on a chip of this block goes (an earn world). A block with a main recipe: that recipe in the Craft tab, or the research card that
 * unlocks it when the recipe is locked. A block that is only mined (or that only a backup row makes, or nobody can get): null, and the bubble stays open with its hint.
 */
export function chipTarget(name: string, ctx: InfoCtx): PointTarget | null {
	if (!earnCounted(name)) return null;
	const recipe = mainRecipeOf(name);
	if (recipe === undefined) return null;
	const missing = missingResearch(recipe, ctx.research)[0];
	return missing === undefined ? { tab: 'craft', id: recipe.id } : { tab: 'research', id: missing };
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** "Missing: 3 Granite, 2 Sand." The shortfall of each need. A long list keeps what fits in one kid sentence (12 words) and ends with "and more". */
export function missingText(missing: readonly MissingNeed[]): string {
	const item = (m: MissingNeed): string => `${m.need - m.have} ${m.label}`;
	const full = `Missing: ${missing.map(item).join(', ')}`;
	if (words(full) <= KID_MAX_WORDS) return `${full}.`;
	const kept: string[] = [];
	for (const m of missing) {
		if (words(`Missing: ${[...kept, item(m)].join(', ')}, and more`) > KID_MAX_WORDS) break;
		kept.push(item(m));
	}
	return `Missing: ${kept.join(', ')}, and more.`;
}

const WHERE_TEXT = { surface: 'Near the surface.', under: 'Under the ground.', deep: 'Deep underground.', trees: 'From trees.' } as const;

/**
 * The where hint as one string: the place, and "Rare." after it when the block is rare. A very common block (stone, deepslate) does not say a place:
 * its median depth is true and misleading, so it says "Easy to find." and, when it is under or deep, "Dig down.". Trees come first: "From trees." always.
 */
export function whereText(w: NonNullable<BlockInfo['where']>): string {
	if (w.common && w.kind !== 'trees') return w.kind === 'surface' ? 'Easy to find.' : 'Easy to find. Dig down.';
	return w.rare ? `${WHERE_TEXT[w.kind]} Rare.` : WHERE_TEXT[w.kind];
}

/** One line of the bubble: its text, and what it is about (the CSS class and the colour come from `kind` and `tone`). */
export type InfoRow = { kind: 'count' | 'source' | 'where' | 'craft' | 'free'; text: string; tone?: 'ok' | 'short' | 'locked' };

/** The rows under the name of the bubble, in order: the count, how to get it, where, and what is missing. An `other` block has none. */
export function blockInfoRows(info: BlockInfo): InfoRow[] {
	if (info.kind === 'free') return [{ kind: 'free', text: 'Free: place it any time.' }];
	if (info.kind === 'other') return [];
	const out: InfoRow[] = [{ kind: 'count', text: info.count > 0 ? `You have ${info.count}.` : 'You have none.' }];
	if (info.source === 'none') out.push({ kind: 'source', text: info.lookFor === undefined ? 'You cannot find this one.' : `You cannot find this one. Look for ${info.lookFor.label}.` });
	else out.push({ kind: 'source', text: info.source === 'mine' ? 'Mine it.' : info.source === 'make' ? 'Make it.' : 'Mine it or make it.' });
	if (info.where !== undefined) out.push({ kind: 'where', text: whereText(info.where) });
	const c = info.craft;
	if (c !== undefined) {
		if (c.state === 'ready') out.push({ kind: 'craft', tone: 'ok', text: 'You can make it now.' });
		else if (c.state === 'locked') out.push({ kind: 'craft', tone: 'locked', text: `Learn ${c.researchLabel ?? 'the card'} to make it.` });
		else out.push({ kind: 'craft', tone: 'short', text: missingText(c.missing) });
	}
	return out;
}

/** The texts of `blockInfoRows`, linted by the tests. */
export function blockInfoLines(info: BlockInfo): string[] {
	return blockInfoRows(info).map((r) => r.text);
}
