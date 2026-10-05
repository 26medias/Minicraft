/** The Village bot: rule-based villages (plaza, well, streets, houses, church, farms), strict kid rules. */
import { villagePlanner } from '../planners/village.js';
import type { BotDef } from './bot.js';

export const townBot: BotDef = {
	id: 'town', title: 'Village bot', stateDir: 'town', family: 'village', planner: villagePlanner, selector: 'rules',
	blasting: false, anchor: 'kid', cooldownMs: 15 * 60_000, what: 'village', restWhere: ' in the plaza',
};
