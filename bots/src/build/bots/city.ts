/** The City bot: rule-based cities (avenues, towers, landmarks), flattening blasts, Julien's kid-help rule, districts packed beside the others. */
import { cityPlanner } from '../planners/city.js';
import { withCityTags } from '../planners/city-tags.js';
import type { BotDef } from './bot.js';

export const cityBot: BotDef = {
	id: 'city', title: 'City bot', stateDir: 'city', family: 'city', planner: () => withCityTags(cityPlanner()), selector: 'rules',
	blasting: true, packed: true, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'city', restWhere: '',
};
