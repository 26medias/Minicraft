/** The Roman bot: a Roman town on a boulevard (the Colosseum once, a temple, villas, a port), built fast (placeMany). */
import { estatePlanner, type EstateLayout } from '../planners/estate.js';
import { withEstateTags } from '../planners/estate-tags.js';
import type { BotDef } from './bot.js';

/**
 * Every lot offers each Roman building, the least built first (the Colosseum only until it stands), so the temple and
 * the port get their turn; at most one temple and one port a district. The port only fits on a shore (registry: coastal).
 */
export const ROMAN_LAYOUT: EstateLayout = {
	id: 'roman',
	minBuildings: 1,
	maxPerDistrict: { roman_colosseum: 1, roman_temple: 1, roman_port: 1 },
	lots(rng, pastKinds) {
		const built = (k: string) => pastKinds.filter((p) => p === k).length;
		const kinds = ['roman_temple', 'roman_port', 'roman_villa'];
		if (!pastKinds.includes('roman_colosseum')) kinds.unshift('roman_colosseum');
		// Ties (none built yet) in a drawn order, so districts differ.
		const order = kinds.map((k) => ({ k, n: built(k), r: rng() })).sort((a, b) => a.n - b.n || a.r - b.r).map((x) => x.k);
		return [order, order, order, order];
	},
};

export const romanPlanner = estatePlanner(ROMAN_LAYOUT);

export const romanBot: BotDef = {
	id: 'roman', title: 'Roman bot', stateDir: 'roman', family: 'roman', planner: () => withEstateTags(romanPlanner()), selector: 'rules',
	blasting: true, fastBuild: true, packed: true, searchRadius: 150, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'Roman town', restWhere: '',
};
