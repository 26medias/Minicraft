import type { PackDef, ResearchDef } from '../mods/types';
import { ACTIVE_PACKS } from '../mods/registry';
import { BUILD_TAB, CORE_RESEARCH } from '../data/research.data';

/** Research (mod system spec §5): `player.research` holds ids; the definitions live in the compiled packs. */

/** The highest tier among the owned research of these definitions (a pack's own), 0 when none. Tiers need not be consecutive. */
export function researchLevel(owned: ReadonlySet<string>, defs: readonly ResearchDef[]): number {
	let level = 0;
	for (const d of defs) if (owned.has(d.id) && d.tier > level) level = d.tier;
	return level;
}

/** The Craft tab a pack's research cards sit on (`packRecipes` files every research under it). */
export function researchTab(pack: PackDef): string {
	return `${pack.name}:research`;
}

/** The Craft tab a research card sits on: the core Build tab for a core research, else its pack's research tab. */
export function researchTabOf(found: { pack: PackDef | null }): string {
	return found.pack === null ? BUILD_TAB : researchTab(found.pack);
}

/**
 * The definition of a research id and the pack that owns it (`pack` is null for a core research), core rows first, then the compiled
 * packs; undefined for an id nobody has (kept in saves, shown nowhere).
 */
export function researchDef(id: string): { def: ResearchDef; pack: PackDef | null } | undefined {
	const core = CORE_RESEARCH.find((r) => r.id === id);
	if (core) return { def: core, pack: null };
	for (const pack of ACTIVE_PACKS) {
		const def = pack.research.find((r) => r.id === id);
		if (def) return { def, pack };
	}
	return undefined;
}

/** What the player reads for a research: its label, else the id. */
export function researchLabel(id: string): string {
	return researchDef(id)?.def.label ?? id;
}

/** The toast when a research is learned: the pack's `learnedText` (e.g. "New: Pebble Shooter!"), else "You learned <label>!". */
export function learnedToast(id: string): string {
	const text = researchDef(id)?.def.learnedText;
	return text !== undefined && text !== '' ? text : `You learned ${researchLabel(id)}!`;
}

/** The ids of the core research (the Build tab). */
export const CORE_RESEARCH_IDS: ReadonlySet<string> = new Set(CORE_RESEARCH.map((r) => r.id));

/** True when the set holds a research of a pack (or one no code knows): a core shape research does not count. The siege hints ask this. */
export function ownsPackResearch(research: ReadonlySet<string>): boolean {
	for (const id of research) if (!CORE_RESEARCH_IDS.has(id)) return true;
	return false;
}
