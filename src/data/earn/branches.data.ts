// Generated once from docs/superpowers/specs/earn-blocks-draft by export-ts.mjs. From now on THIS file is the source of truth: edit it by hand.
import type { CraftTabDef } from '../recipes.data';
import type { EarnBranchRow } from './types';

/** The Craft tab of a branch. Pack tabs are `<pack>:<id>`; core tabs have no colon. */
export const EARN_TAB_PREFIX = 'earn:';
export const earnTab = (branch: string): string => `${EARN_TAB_PREFIX}${branch}`;
/**
 * The Start tab: every recipe known at the start (no research card, or a card of the three free roots) sits here, so a new player finds the
 * crafting table without knowing which branch it belongs to. It is NOT a branch: no research card sits on it. An earn world draws it FIRST.
 */
export const EARN_START_TAB = `${EARN_TAB_PREFIX}start`;
export const EARN_START_TAB_DEF: CraftTabDef = { id: EARN_START_TAB, title: 'Start', iconBlock: 'crafting_table' };

export const EARN_BRANCHES: readonly EarnBranchRow[] = [
	{ id: 'wood', label: 'Wood', color: '#b8824a', icon: 'oak_log' },
	{ id: 'stone', label: 'Stone', color: '#8c9096', icon: 'stone_bricks' },
	{ id: 'color', label: 'Colors', color: '#d6559b', icon: 'magenta_wool' },
	{ id: 'ice', label: 'Ice and Glass', color: '#5cc3e8', icon: 'blue_ice' },
	{ id: 'metal', label: 'Metal', color: '#d9a441', icon: 'iron_block' },
	{ id: 'nether', label: 'Nether', color: '#b23a3a', icon: 'netherrack' },
	{ id: 'end', label: 'The End', color: '#8e6bc4', icon: 'purpur_block' },
	{ id: 'light', label: 'Light', color: '#f1d65a', icon: 'sea_lantern' },
	{ id: 'garden', label: 'Garden', color: '#6aa84f', icon: 'pumpkin' },
	{ id: 'ocean', label: 'Ocean', color: '#2f8fa8', icon: 'tube_coral_block' },
	{ id: 'work', label: 'Workshop', color: '#a0714f', icon: 'crafting_table' },
];

/** The Craft tabs of the branches, in branch order. An earn world adds them after the core tabs (the Start tab, `EARN_START_TAB_DEF`, goes before all of them). */
export const EARN_TAB_DEFS: readonly CraftTabDef[] = EARN_BRANCHES.map((b): CraftTabDef => ({ id: earnTab(b.id), title: b.label, iconBlock: b.icon }));
