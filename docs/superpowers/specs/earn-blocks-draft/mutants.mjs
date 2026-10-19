// Mutation runner for the design checker. Each mutant breaks a COPY of the design in one way; build.mjs must fail with the expected message.
// Run: REPO_ROOT=<repo> node mutants.mjs     (a mutant whose pattern is not found counts as a failure of THIS file, not a pass)
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const M = [
	// [name, file, from, to, expected message part]
	['recipe output count 0', 'recipes.mjs', "add('lamp', 2,", "add('lamp', 0,", 'output count'],
	['ingredient count 0', 'recipes.mjs', "add('stone_bricks', 4, [one('stone', 4)]", "add('stone_bricks', 4, [one('stone', 0)]", 'need count 0'],
	['recipe with no needs (free block)', 'recipes.mjs', "add('crafting_table', 1, [anyOf(PLANKS, 4)], null);", "add('crafting_table', 1, [], null);", 'needs is empty'],
	['treasure block as ingredient', 'recipes.mjs', "add('lamp', 2, [one('glass', 2), ore('coal', 1)]", "add('lamp', 2, [one('glass', 2), one('treasure_block', 1)]", 'can never be an ingredient'],
	['backup recipe makes a stone loop', 'recipes.mjs', "add('cobblestone', 2, [one('stone', 1)], null);", "add('cobblestone', 2, [one('stone', 1)], null);\n\tadd('stone', 2, [one('cobblestone', 1)], null, { alt: true });", 'free copy loop'],
	['missing recipe', 'recipes.mjs', "\tadd('lodestone', 1,", "\t// add('lodestone', 1,", 'no recipe for'],
	['two main recipes for one block', 'recipes.mjs', "add('cobblestone', 2, [one('stone', 1)], null);", "add('cobblestone', 2, [one('stone', 1)], null);\n\tadd('cobblestone', 3, [one('stone', 1)], null);", 'more than one primary'],
	['ingredient is a retired block', 'recipes.mjs', "add('bricks', 4, [one('clay', 4), one('stone', 2)]", "add('bricks', 4, [one('retired_5', 4), one('stone', 2)]", 'is not a block'],
	['recipe cycle', 'recipes.mjs', "add('quartz_block', 4, [one('calcite', 4), one('diorite', 2)]", "add('quartz_block', 4, [one('quartz_bricks', 1)]", 'recipe cycle'],
	['study block needs a later research (loom needs wool)', 'recipes.mjs', "add('loom', 1, [anyOf(PLANKS, 2), anyOf(LEAVES, 4)]", "add('loom', 1, [anyOf(PLANKS, 2), one('white_wool', 2)]", 'is not makeable from its'],
	['unknown research id on a recipe', 'recipes.mjs', "'ocean_dead'", "'ocean_deadx'", 'unknown research'],
	['research cost count 0', 'research.mjs', "one('granite', 6)", "one('granite', 0)", 'need count 0'],
	['research that unlocks nothing', 'research.mjs', "export const RESEARCH = [", "export const RESEARCH = [\n\t['zz_test', 'Zz', 'wood', ['wood_strip'], [CT], 'oak_log', 'x'],", 'unlocks no recipe'],
	['research cycle', 'research.mjs', "['wood_strip', 'Axe Work', 'wood', [], [],", "['wood_strip', 'Axe Work', 'wood', ['wood_bark'], [CT],", 'research cycle'],
	['research cost from a later card', 'research.mjs', "[FU, one('clay', 8), one('stone', 8), ore('coal', 2)], 'bricks'", "[FU, one('clay', 8), one('obsidian', 1), ore('coal', 2)], 'bricks'", 'is not makeable from its ancestors'],
	['sticker for plain diamond only', 'achievements.mjs', "blocks: [ore('diamond')] }, 'Mine your first diamond.'", "blocks: ['diamond_ore'] }, 'Mine your first diamond.'", 'can be had'],
	['sticker rule kind typo', 'achievements.mjs', "{ kind: 'pickaxe', tier: t }", "{ kind: 'pickax', tier: t }", 'unknown rule kind'],
	['pickaxe tier 9', 'achievements.mjs', "{ kind: 'pickaxe', tier: t }", "{ kind: 'pickaxe', tier: 9 }", 'pickaxe tier 9'],
	['scholar n too big', 'achievements.mjs', "{ kind: 'scholar', n: 25 }", "{ kind: 'scholar', n: 99 }", 'scholar n 99'],
	['counter stat typo', 'achievements.mjs', "stat: 'placed', n }", "stat: 'placd', n }", 'counter placd'],
	['variety larger than the catalog', 'achievements.mjs', "{ kind: 'variety', n: 300 }", "{ kind: 'variety', n: 4000 }", 'variety 4000'],
	['quest have n 0', 'quests.mjs', "have('crafting_table', 1)", "have('crafting_table', 0)", 'have n 0'],
	['quest after an unknown id', 'quests.mjs', "['wood', 'ob_glass', ['wood_graft']", "['wood', 'ob_glassx', ['wood_graft']", 'unknown after'],
	['quest cycle', 'quests.mjs', "after: i ? [ob[i - 1][0]] : []", "after: i ? [ob[i - 1][0]] : ['ob_glass']", 'quest cycle'],
	['chain starts before its research is learned', 'quests.mjs', "['nether', 'metal_metal_smelt_learn', ['nether_forge']", "['nether', 'ob_glass', ['nether_forge']", 'are not learned before it'],
	['make quest for a mined block', 'quests.mjs', "['wood', 'ob_glass', ['wood_graft'], 'jungle_log']", "['wood', 'ob_glass', ['wood_graft'], 'stone']", 'is not crafted'],
	['color chain stops before Color Mixing', 'quests.mjs', "['color_weave', 'color_mix'], 'purple_wool'", "['color_weave'], 'purple_wool'", 'is not makeable with the research'],
	['quest goal kind typo', 'quests.mjs', "kind: 'made', block: sig", "kind: 'mdae', block: sig", 'unknown goal kind'],
	// ---- added after the second review (each one is a fault the reviewers found or that the repair could bring)
	['backup recipe loops through an any-of need', 'recipes.mjs', "add('cobblestone', 2, [one('stone', 1)], null);", "add('cobblestone', 2, [one('stone', 1)], null);\n\tadd('stone', 2, [anyOf(['cobblestone', 'cobbled_deepslate'], 1)], null, { alt: true });", 'free copy loop'],
	['first-hour quest needs pickaxe tier 7', 'quests.mjs', "[{ kind: 'pickaxe', tier: 2 }]", "[{ kind: 'pickaxe', tier: 7 }]", 'first-hour pickaxe tier'],
	['worldgen starts to write plain redstone ore (pinned list drifts)', 'build.mjs', "const EXPECTED_NEVER = ['redstone_ore', ", "const EXPECTED_NEVER = [", 'never-written list changed'],
	['a fourth free root card', 'research.mjs', "['ice_work', 'Ice and Tint', 'ice', ['stone_cut'], [one('glass', 2), wet(8), one('calcite', 4)]", "['ice_work', 'Ice and Tint', 'ice', [], []", 'free root cards changed'],
	['a quest already true at birth (start kit holds 16 logs)', 'quests.mjs', "[have('crafting_table', 1)]", "[have('oak_log', 8)]", 'already true at birth'],
	['a learn quest for a free root card', 'quests.mjs', "['stone', 'ob_glass', ['stone_polish'], 'polished_granite']", "['stone', 'ob_glass', ['stone_cut', 'stone_polish'], 'polished_granite']", 'free root card'],
	['a quest card that does not match its learn goal', 'quests.mjs', "goal: [{ kind: 'learn', research: nid }], card: nid,", "goal: [{ kind: 'learn', research: nid }], card: 'stone_cut',", 'does not match its learn goal'],
	['a paid card that unlocks only a backup recipe', [['research.mjs', "export const RESEARCH = [", "export const RESEARCH = [\n\t['zz_alt', 'Zz', 'wood', ['wood_strip'], [CT], 'oak_log', 'x'],"], ['recipes.mjs', "add('cobblestone', 2, [one('stone', 1)], null);", "add('cobblestone', 2, [one('stone', 1)], null);\n\tadd('gravel', 2, [one('sand', 1)], 'zz_alt', { alt: true });"]], 'unlocks no recipe'],
	['a made sticker for a mined block', 'achievements.mjs', "{ kind: 'made', block: 'glass' }", "{ kind: 'made', block: 'stone' }", 'is not crafted'],
	['a sticker group of two never-written names', 'achievements.mjs', "blocks: [ore('diamond')] }, 'Mine your first diamond.'", "blocks: [['diamond_ore', 'redstone_ore']] }, 'Mine your first diamond.'", 'can be had'],
	['the board opens a chain that does not exist', 'quests.mjs', "export const OPEN_ORDER = ['stone', ", "export const OPEN_ORDER = ['ghost', 'stone', ", 'no chain called ghost'],
	// ---- added after the third check
	['an R1 quest waits for an R2 make quest (the board stalls)', 'quests.mjs', "['color', 'ob_glass', ['color_weave', 'color_mix'], 'purple_wool']", "['color', 'work_make', ['color_weave', 'color_mix'], 'purple_wool']", 'would stall in R1'],
	['the start kit shrinks to 8 logs', 'quests.mjs', "oak_log: 16", "oak_log: 8", 'start kit holds'],
	['an any-of goal the kit meets only as a sum', 'quests.mjs', "[have(PLANKS, 8)]", "[have(['oak_log', 'coal_ore'], 18)]", 'already true at birth'],
	['a first-hour sticker goes back to a held key', 'achievements.mjs', "{ kind: 'made', block: 'glass' }", "{ kind: 'collect', blocks: ['glass'] }", 'not made'],
	['a make quest is tagged R1', 'quests.mjs', "line: 'Craft one.', release: 'R2'", "line: 'Craft one.', release: 'R1'", 'uses a counter goal but is tagged'],
	['the board opens Wood before Stone', 'quests.mjs', "export const OPEN_ORDER = ['stone', 'wood',", "export const OPEN_ORDER = ['wood', 'stone',", 'OPEN_ORDER changed'],
	['the board drops the Metal chain', 'quests.mjs', "'ice', 'metal'", "'ice'", 'OPEN_ORDER changed'],
	['the board lists a chain twice', 'quests.mjs', "'ice', 'metal'", "'ice', 'ice', 'metal'", 'OPEN_ORDER changed'],
	['two research cards with one id', 'research.mjs', "export const RESEARCH = [", "export const RESEARCH = [\n\t['stone_cut', 'Dup', 'stone', [], [], 'stone', 'x'],", 'duplicate research ids'],
	['a backup loop through an any-of in a middle step', 'recipes.mjs', "add('cobblestone', 2, [one('stone', 1)], null);", "add('cobblestone', 2, [anyOf(['stone', 'deepslate'], 1)], null);\n\tadd('stone', 2, [one('cobblestone', 1)], null, { alt: true });", 'any-of step'],
	['a first-hour goal for a deep ore', 'quests.mjs', "[have('stone', 10)]", "[have('deepslate_diamond_ore', 10)]", 'cannot reach'],
];
// The copies run from a temp folder, so the repo path must be passed in (default: four levels above this file).
const env = { ...process.env, NO_WRITE: '1', REPO_ROOT: process.env.REPO_ROOT ?? resolve(HERE, '../../../..') };
let fails = 0;
const run = (dir) => spawnSync('node', ['build.mjs'], { cwd: dir, env, encoding: 'utf8' });
const base = mkdtempSync(join(tmpdir(), 'mut-'));
cpSync(HERE, join(base, 'd'), { recursive: true, filter: (p) => !p.endsWith('design.json') });
const control = run(join(base, 'd'));
const ctlOk = control.stdout.includes('VALID: no problems');
console.log(`${ctlOk ? 'ok  ' : 'FAIL'} control (no change) is valid`);
if (!ctlOk) { fails++; console.log(control.stdout.slice(0, 400), control.stderr.slice(0, 400)); }
for (const entry of M) {
	const name = entry[0];
	const edits = Array.isArray(entry[1]) ? entry[1] : [[entry[1], entry[2], entry[3]]];
	const expect = Array.isArray(entry[1]) ? entry[2] : entry[4];
	const dir = join(base, 'm');
	rmSync(dir, { recursive: true, force: true });
	cpSync(join(base, 'd'), dir, { recursive: true });
	let missing = null;
	for (const [file, from, to] of edits) {
		const src = readFileSync(join(dir, file), 'utf8');
		if (!src.includes(from)) { missing = file; break; }
		writeFileSync(join(dir, file), src.replace(from, to));
	}
	if (missing) { console.log(`FAIL ${name}: pattern not found in ${missing}`); fails++; continue; }
	const r = run(dir);
	const out = r.stdout + r.stderr;
	const red = out.includes('PROBLEMS') && out.includes(expect);
	console.log(`${red ? 'ok  ' : 'FAIL'} ${name}${red ? '' : `  (expected "${expect}", got: ${out.split('\n').slice(0, 3).join(' | ').slice(0, 200)})`}`);
	if (!red) fails++;
}
rmSync(base, { recursive: true, force: true });
console.log(fails === 0 ? `ALL ${M.length} MUTANTS CAUGHT` : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
