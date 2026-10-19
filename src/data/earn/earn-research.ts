import type { Recipe } from '../recipes.data';
import type { ResearchDef } from '../../mods/types';
import { earnTab } from './branches.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';

/** A research card of the earn tree: a ResearchDef, plus the branch it sits on and the line a child reads. `ResearchDef` has no branch field. */
export type EarnResearchDef = ResearchDef & { branch: string; line: string };

const rowById = new Map(EARN_RESEARCH_ROWS.map((r) => [r.id, r]));
const tierMemo = new Map<string, number>();
/** 1 for a card with no parent, else one more than its highest parent. The checker proves there is no cycle. */
function tierOf(id: string): number {
	const hit = tierMemo.get(id);
	if (hit !== undefined) return hit;
	const row = rowById.get(id);
	const t = row && row.requires.length > 0 ? 1 + Math.max(...row.requires.map(tierOf)) : 1;
	tierMemo.set(id, t);
	return t;
}

/** The research cards of the earn tree. NOT part of CORE_RESEARCH: the cards show in a world only after the flip. */
export const EARN_RESEARCH: readonly EarnResearchDef[] = Object.freeze(
	EARN_RESEARCH_ROWS.map((r): EarnResearchDef => {
		const def: EarnResearchDef = { id: r.id, label: r.label, tier: tierOf(r.id), iconBlock: r.icon, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), branch: r.branch, line: r.line };
		if (r.requires.length > 0) def.requires = [...r.requires];
		return def;
	}),
);

/** The research cards as recipes (output `research`), one per card, on the tab of their branch. */
export const EARN_RESEARCH_RECIPES: readonly Recipe[] = Object.freeze(
	EARN_RESEARCH.map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'research', id: r.id }, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), tab: earnTab(r.branch) };
		if (r.requires) recipe.requires = [...r.requires];
		return recipe;
	}),
);

/** The ids of the earn cards. They join CORE_RESEARCH_IDS at once (ids only), so `ownsPackResearch` stays right. */
export const EARN_RESEARCH_IDS: ReadonlySet<string> = new Set(EARN_RESEARCH.map((r) => r.id));
/** The free root cards: learned when a world is born or gifted. */
export const EARN_ROOT_IDS: readonly string[] = Object.freeze(EARN_RESEARCH_ROWS.filter((r) => r.needs.length === 0).map((r) => r.id));
