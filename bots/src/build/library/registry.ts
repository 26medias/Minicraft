/**
 * The building library: every building any build bot can put up, described once. A planner picks buildings by kind
 * (the village and city bots, from their own fixed lists) or by tags within a family (the Smart City bot), and draws
 * them with blueprintOf(). Adding a building = writing its generator and adding one row here (bots/src/build/README.md).
 */
import { estateMansion, palaceMansion, romanVilla, romanTemple, romanPort, romanColosseum } from './large.js';
import type { Blueprint } from './draft.js';
import { STYLE_FAMILIES, type CityStyle, type RoadStyle, type TownStyle } from './styles.data.js';
import { blacksmith, church, farm, house, houseBig, library, stall, well } from './village.js';
import { apartment, mansion, office, park, skyscraper } from './city.js';
import { cityHall, fireStation, hospital, hotel, mall, roundTower, school, stadium, supertall } from './landmarks.js';

export interface BuildingDef {
	/** Unique id: the value in plans, logs and state files. Never rename one that live bots have saved. */
	kind: string;
	/** "a hospital": the status line. */
	name: string;
	/** At most 6 words: the option text when Jev chooses (with the name). */
	describe: string;
	/** The style family its generator draws from (STYLE_FAMILIES). */
	family: 'village' | 'city' | 'mansion' | 'roman';
	/** What it is and where it belongs, for planners that pick by tag (e.g. 'tall', 'civic', 'home', 'outskirts'). */
	tags: readonly string[];
	/** At most one per city (the planner enforces it). */
	once?: boolean;
	/** More than one floor: the walk test proves every floor is reachable from the door. */
	multiStorey?: boolean;
	/**
	 * Stands on the shore (a port): its front on land, the rest a deck over the water (any depth, never lava, its
	 * floor above the water; nothing is ever placed into the water). At least COASTAL_SHARE of its lot must be water.
	 */
	coastal?: boolean;
	generate(style: TownStyle, seed: number): Blueprint;
}

const village = (kind: string, name: string, describe: string, tags: string[], generate: (s: TownStyle, seed: number) => Blueprint): BuildingDef =>
	({ kind, name, describe, family: 'village', tags: ['village', ...tags], generate });
const city = (kind: string, name: string, describe: string, tags: string[], generate: (s: CityStyle, seed: number) => Blueprint, extra: Partial<BuildingDef> = {}): BuildingDef =>
	({ kind, name, describe, family: 'city', tags: ['city', ...tags], generate: (s, seed) => generate(s as CityStyle, seed), ...extra });

const large = (family: 'mansion' | 'roman', kind: string, name: string, describe: string, tags: string[], generate: (s: CityStyle, seed: number) => Blueprint, multiStorey = false, coastal = false): BuildingDef =>
	({ kind, name, describe, family, tags: ['large', ...tags], multiStorey, coastal, generate: (s, seed) => generate(s as CityStyle, seed) });

export const LIBRARY: readonly BuildingDef[] = [
	village('house', 'a cottage', 'a cosy little cottage', ['home'], house),
	village('house_big', 'a family house', 'a big family house', ['home'], houseBig),
	village('blacksmith', "the blacksmith's forge", 'a forge with an anvil', ['work'], blacksmith),
	village('library', 'the library', 'a library full of books', ['civic'], library),
	village('church', 'the church with its bell tower', 'a church with a bell tower', ['civic', 'landmark'], church),
	village('farm', 'a farm field', 'a farm field with crops', ['farm'], farm),
	village('stall', 'a market stall', 'a striped market stall', ['shop'], stall),
	village('well', 'the village well', 'a stone well', ['plaza'], well),
	city('skyscraper', 'a skyscraper', 'a glass skyscraper', ['tall', 'work'], skyscraper, { multiStorey: true }),
	city('office', 'an office tower', 'an office tower', ['commercial', 'work'], office, { multiStorey: true }),
	city('apartment', 'an apartment building', 'apartments with balconies', ['home'], apartment, { multiStorey: true }),
	city('mansion', 'a big mansion', 'a big mansion with a porch', ['home', 'outskirts'], mansion, { multiStorey: true }),
	city('park', 'a city park', 'a park with a fountain', ['park', 'outskirts'], park),
	city('supertall', 'a supertall tower', 'the tallest tower with a spire', ['tall', 'landmark'], supertall, { once: true, multiStorey: true }),
	city('round_tower', 'a round glass tower', 'a round tower with a spiral', ['tall'], roundTower, { multiStorey: true }),
	city('hotel', 'a hotel with a rooftop pool', 'a hotel with a rooftop pool', ['tall', 'commercial'], hotel, { multiStorey: true }),
	city('hospital', 'the hospital', 'a hospital with a helipad', ['civic'], hospital, { once: true, multiStorey: true }),
	city('fire_station', 'the fire station', 'a fire station with trucks', ['civic', 'outskirts'], fireStation, { once: true, multiStorey: true }),
	city('school', 'the school', 'a school with a clock', ['civic', 'outskirts'], school, { once: true, multiStorey: true }),
	city('city_hall', 'the city hall', 'a city hall with a dome', ['civic', 'landmark'], cityHall, { once: true, multiStorey: true }),
	city('mall', 'a shopping mall', 'a mall with four shops', ['commercial'], mall, { once: true, multiStorey: true }),
	city('stadium', 'the stadium', 'a stadium with floodlights', ['park', 'outskirts', 'landmark'], stadium, { once: true }),
	large('mansion', 'estate_mansion', 'a grand estate', 'three floors of spacious decorated suites', ['home'], estateMansion, true),
	large('mansion', 'palace_mansion', 'a palatial mansion', 'four floors beneath a raised roof', ['home', 'landmark'], palaceMansion, true),
	large('roman', 'roman_villa', 'a Roman villa', 'courtyard villa with columned galleries', ['home'], romanVilla, true),
	large('roman', 'roman_temple', 'a Roman temple', 'monumental columns and a pediment', ['civic', 'landmark'], romanTemple),
	large('roman', 'roman_port', 'a Roman port', 'quays piers cargo sheds and beacon', ['work', 'harbour'], romanPort, false, true),
	large('roman', 'roman_colosseum', 'the Colosseum', 'arched arena with stepped spectator terraces', ['civic', 'landmark'], romanColosseum),
];

const BY_KIND = new Map(LIBRARY.map((d) => [d.kind, d]));

/** The building of that kind; throws for an unknown kind (a typo, or a kind a newer version saved). */
export function def(kind: string): BuildingDef {
	const d = BY_KIND.get(kind);
	if (!d) throw new Error(`unknown building kind "${kind}"`);
	return d;
}

/** The buildings of `family` with every tag in `all` and none in `none`, in library order. */
export function byTags(family: string, all: readonly string[], none: readonly string[] = []): BuildingDef[] {
	return LIBRARY.filter((d) => d.family === family && all.every((t) => d.tags.includes(t)) && !none.some((t) => d.tags.includes(t)));
}

export function blueprintOf(kind: string, style: TownStyle, seed: number): Blueprint {
	return def(kind).generate(style, seed);
}

/** The style of `family` (village, city, mansion, roman) for the road builder: `index` wraps round the family's styles. Throws for an unknown family. */
export function roadStyleOf(family: string, index = 0): RoadStyle {
	const set = STYLE_FAMILIES[family];
	if (!set) throw new Error(`unknown style family "${family}"`);
	return set[((index % set.length) + set.length) % set.length];
}
