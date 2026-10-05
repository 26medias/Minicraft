/**
 * The Smart City bot: the City bot's avenues, blasts and kid-help rule, with Jev choosing where each district goes,
 * its look, each block's building and the build order (--brain jev; the rules' answer when Jev is down).
 */
import { smartCityPlanner } from '../planners/smart-city.js';
import { withCityTags } from '../planners/city-tags.js';
import type { BotDef } from './bot.js';

export const smartCityBot: BotDef = {
	id: 'smartcity', title: 'Smart City bot', stateDir: 'smartcity', family: 'city', planner: () => withCityTags(smartCityPlanner()), selector: 'jev',
	blasting: true, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'city', restWhere: '',
};
