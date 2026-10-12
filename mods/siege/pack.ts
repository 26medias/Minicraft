/**
 * The Treasure Siege pack (spec B): monsters walk to your Treasure Block and you build things that pop them.
 * Folder `siege`, `PackDef.name` `siege`, ids from 1100, tiles `siege_*`. SHIPPED (`src/mods/shipped.ts`): compiled into the
 * production bundle and ON for every player in every world (no switches, 2026-10-12): the shipped list is the one place to enable,
 * disable or upgrade it (remove it from `SHIPPED_ALL` to turn it off).
 *
 * Bundler rule: the whole pack is built inside ONE function, and the module's only top-level statement is `export default`
 * of a pure call of it. A pure call that has spread or property arguments is NOT dropped by Rollup, so every spread and
 * property read stays inside `buildPack`. `scripts/check-dist.ts` fails a production build that holds a pack that must not ship.
 *
 * Rows only: the ids come from `ids.json` (written by `npm run gen-mod-ids`, append-only), imported here and nowhere else.
 */
import { definePack } from '../../src/mods/types';
import ids from './ids.json';
import { siegeModels, siegeProjectiles } from './models';
import { siegeRecipes, siegeTabs } from './recipes';
import { siegeResearch } from './research';
import { siegeRules } from './rules';
import { WAVE_CODE_KEYS } from './rules/director';
import { siegeSounds } from './sounds';
import { siegeBlocks } from './tiles';

function buildPack() {
	const content = siegeBlocks();
	return /* @__PURE__ */ definePack({
		name: 'siege',
		label: 'Treasure Siege',
		blurb: 'Monsters walk to your Treasure Block. Build things that pop them.',
		idRange: [1100, 1299],
		ids,
		usesTreasure: true,
		// The test codes for parents (docs/siege.md). Inside buildPack: a spread of a property read stays out of the top level.
		codes: [...WAVE_CODE_KEYS],
		// Roster-aware from C2b on; no server enables the pack before then (spec C C26).
		multiplayer: true,
		blocks: content.blocks,
		derivedTextures: content.derivedTextures,
		research: siegeResearch(),
		recipes: siegeRecipes(),
		craftTabs: siegeTabs(),
		// All five defences are indexed; the mine too.
		trackedBlocks: ['pebble_shooter', 'berry_turret', 'pop_mine', 'arc_cannon', 'big_berry_turret'],
		mobModels: siegeModels(),
		projectiles: siegeProjectiles(),
		sounds: siegeSounds(),
		rules: siegeRules,
	});
}

export default /* @__PURE__ */ buildPack();
