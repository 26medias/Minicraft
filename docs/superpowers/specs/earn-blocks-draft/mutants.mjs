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
	['chain starts before its research is learned', 'quests.mjs', "['nether', 'metal_make', ['nether_forge']", "['nether', 'ob_glass', ['nether_forge']", 'are not learned before it'],
	['make quest for a mined block', 'quests.mjs', "['wood', 'ob_glass', ['wood_graft'], 'jungle_log']", "['wood', 'ob_glass', ['wood_graft'], 'stone']", 'is not crafted'],
	['color chain stops before Color Mixing', 'quests.mjs', "['color_weave', 'color_mix'], 'purple_wool'", "['color_weave'], 'purple_wool'", 'is not makeable with the research'],
	['quest goal kind typo', 'quests.mjs', "kind: 'made', block: sig", "kind: 'mdae', block: sig", 'unknown goal kind'],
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
for (const [name, file, from, to, expect] of M) {
	const dir = join(base, 'm');
	rmSync(dir, { recursive: true, force: true });
	cpSync(join(base, 'd'), dir, { recursive: true });
	const src = readFileSync(join(dir, file), 'utf8');
	if (!src.includes(from)) { console.log(`FAIL ${name}: pattern not found in ${file}`); fails++; continue; }
	writeFileSync(join(dir, file), src.replace(from, to));
	const r = run(dir);
	const out = r.stdout + r.stderr;
	const red = out.includes('PROBLEMS') && out.includes(expect);
	console.log(`${red ? 'ok  ' : 'FAIL'} ${name}${red ? '' : `  (expected "${expect}", got: ${out.split('\n').slice(0, 3).join(' | ').slice(0, 200)})`}`);
	if (!red) fails++;
}
rmSync(base, { recursive: true, force: true });
console.log(fails === 0 ? `ALL ${M.length} MUTANTS CAUGHT` : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
