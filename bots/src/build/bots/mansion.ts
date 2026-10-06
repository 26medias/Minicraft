/** The Mansion bot: a boulevard of grand estates and palatial mansions, built fast (placeMany), the city's kid-help rule. */
import { estatePlanner, type EstateLayout } from '../planners/estate.js';
import { withEstateTags } from '../planners/estate-tags.js';
import type { BotDef } from './bot.js';

/** Up to two mansions a side, facing each other across the boulevard; the drawn one first, the other if it won't fit. */
export const MANSION_LAYOUT: EstateLayout = {
	id: 'mansion',
	minBuildings: 1,
	lots(rng) {
		const kinds = rng() < 0.5 ? ['palace_mansion', 'estate_mansion'] : ['estate_mansion', 'palace_mansion'];
		return [kinds, [...kinds].reverse(), [...kinds].reverse(), kinds];
	},
};

export const mansionPlanner = estatePlanner(MANSION_LAYOUT);

export const mansionBot: BotDef = {
	id: 'mansion', title: 'Mansion bot', stateDir: 'mansion', family: 'mansion', planner: () => withEstateTags(mansionPlanner()), selector: 'rules',
	blasting: true, fastBuild: true, packed: true, searchRadius: 150, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'mansion row', restWhere: '',
};
