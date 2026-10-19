import type { PackDef, ResearchDef } from '../mods/types';
import { ACTIVE_PACKS } from '../mods/registry';
import { BUILD_TAB, CORE_RESEARCH } from '../data/research.data';
import { EARN_RESEARCH, EARN_RESEARCH_IDS } from '../data/earn/earn-research';
import { earnTab } from '../data/earn/branches.data';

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

/** The Craft tab a research card sits on: the branch tab for an earn card, the core Build tab for a core research, else its pack's research tab. */
export function researchTabOf(found: { pack: PackDef | null; branch?: string }): string {
	if (found.pack !== null) return researchTab(found.pack);
	return found.branch === undefined ? BUILD_TAB : earnTab(found.branch);
}

/**
 * The definition of a research id and the pack that owns it (`pack` is null for a core or earn research; an earn card also carries its
 * `branch`). Core rows first, then the earn cards, then the compiled packs; undefined for an id nobody has (kept in saves, shown nowhere).
 */
export function researchDef(id: string): { def: ResearchDef; pack: PackDef | null; branch?: string } | undefined {
	const core = CORE_RESEARCH.find((r) => r.id === id);
	if (core) return { def: core, pack: null };
	const earn = EARN_RESEARCH.find((r) => r.id === id);
	if (earn) return { def: earn, pack: null, branch: earn.branch };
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

/** The ids of the core research (the Build tab) and of the earn cards (ids only: the cards are not core research). */
export const CORE_RESEARCH_IDS: ReadonlySet<string> = new Set([...CORE_RESEARCH.map((r) => r.id), ...EARN_RESEARCH_IDS]);

/** True when the set holds a research of a pack (or one no code knows): a core shape research does not count. The siege hints ask this. */
export function ownsPackResearch(research: ReadonlySet<string>): boolean {
	for (const id of research) if (!CORE_RESEARCH_IDS.has(id)) return true;
	return false;
}
