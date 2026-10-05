/** The Roman bot: a Roman town on a boulevard (the Colosseum once, a temple, villas, a port), built fast (placeMany). */
import { estatePlanner, type EstateLayout } from '../planners/estate.js';
import type { BotDef } from './bot.js';

/**
 * The first lot takes the Colosseum, once in the bot's whole world; then a temple, the port and villas. At most one
 * temple and one port a district.
 */
export const ROMAN_LAYOUT: EstateLayout = {
	id: 'roman',
	minBuildings: 1,
	lots(rng, pastKinds) {
		const first = pastKinds.includes('roman_colosseum') ? ['roman_villa'] : ['roman_colosseum', 'roman_villa'];
		const harbourFirst = rng() < 0.5;
		return [
			first,
			['roman_temple', 'roman_villa'],
			harbourFirst ? ['roman_port', 'roman_villa'] : ['roman_villa'],
			harbourFirst ? ['roman_villa'] : ['roman_port', 'roman_villa'],
		];
	},
};

export const romanPlanner = estatePlanner(ROMAN_LAYOUT);

export const romanBot: BotDef = {
	id: 'roman', title: 'Roman bot', stateDir: 'roman', family: 'roman', planner: romanPlanner, selector: 'rules',
	blasting: true, fastBuild: true, packed: true, searchRadius: 150, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'Roman town', restWhere: '',
};
