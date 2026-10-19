// One-shot export of the design source to src/data/earn/*.data.ts. After it runs, THE TS FILES ARE THE SOURCE OF TRUTH: edit them by hand.
// Run from the repo root:  node docs/superpowers/specs/earn-blocks-draft/export-ts.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecipes } from './recipes.mjs';
import { RESEARCH, BRANCHES } from './research.mjs';
import { buildAchievements, GROUPS } from './achievements.mjs';
import { buildQuests, GOAL_KINDS, BIRTH_KIT, OPEN_ORDER, STARTER_MAX_TIER, START_HAVE_OK, FIRST_HOUR_LOGS } from './quests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const OUT = `${ROOT}/src/data/earn`;
// The TS files are hand-edited after the first run. Refuse to overwrite them (gate 2: a re-run silently destroys hand edits).
if (existsSync(`${OUT}/recipes.earn.data.ts`) && !process.argv.includes('--force')) {
	console.error('src/data/earn already holds data. Re-running would destroy hand edits. Pass --force only on purpose.');
	process.exit(1);
}
mkdirSync(OUT, { recursive: true });

const BANNER = '// Generated once from docs/superpowers/specs/earn-blocks-draft by export-ts.mjs. From now on THIS file is the source of truth: edit it by hand.\n';
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));
function lit(v) {
	if (v === null) return 'null';
	if (typeof v === 'string') return q(v);
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	if (Array.isArray(v)) return `[${v.map(lit).join(', ')}]`;
	return `{ ${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${key(k)}: ${lit(x)}`).join(', ')} }`;
}
const rows = (items) => items.map((r) => `\t${lit(r)},`).join('\n');
const conv = (nd) => ({ anyOf: nd.any, count: nd.n });
const write = (file, body) => writeFileSync(`${OUT}/${file}`, BANNER + body);

// ---- research
const nodes = RESEARCH.map(([id, label, branch, requires, needs, icon, line]) => ({ id, label, branch, requires, needs: needs.map(conv), icon, line }));
const nodeById = new Map(nodes.map((n) => [n.id, n]));
write('research.earn.data.ts', `import type { EarnResearchRow } from './types';\n\nexport const EARN_RESEARCH_ROWS: readonly EarnResearchRow[] = [\n${rows(nodes)}\n];\n`);

// ---- branches (the 11 earn branches; 'build' is the existing Build tab)
const branchRows = Object.entries(BRANCHES).filter(([k]) => k !== 'build').map(([id, b]) => ({ id, label: b.label, color: b.color, icon: b.icon }));
write('branches.data.ts', `import type { EarnBranchRow } from './types';\n\n/** The Craft tab of a branch. Pack tabs are \`<pack>:<id>\`; core tabs have no colon. */\nexport const EARN_TAB_PREFIX = 'earn:';\nexport const earnTab = (branch: string): string => \`\${EARN_TAB_PREFIX}\${branch}\`;\n\nexport const EARN_BRANCHES: readonly EarnBranchRow[] = [\n${rows(branchRows)}\n];\n`);

// ---- recipes. A start recipe (no research) sits on the tab of the branch that fits it.
const START_BRANCH = (out) => (out.endsWith('_planks') ? 'wood' : { cobblestone: 'stone', furnace: 'stone', crafting_table: 'work', glass: 'ice', lamp: 'light' }[out]);
const altCount = new Map();
const recipeRows = buildRecipes().map((r) => {
	const branch = r.rs ? nodeById.get(r.rs).branch : START_BRANCH(r.out);
	if (!branch) throw new Error(`no branch for ${r.out}`);
	let id = `e_${r.out}`;
	if (r.alt) { const k = (altCount.get(r.out) ?? 0) + 1; altCount.set(r.out, k); id = `${id}_b${k}`; }
	return { id, out: r.out, count: r.n, needs: r.needs.map(conv), research: r.rs, branch, ...(r.alt ? { alt: true } : {}) };
});
write('recipes.earn.data.ts', `import type { EarnRecipeRow } from './types';\n\nexport const EARN_RECIPE_ROWS: readonly EarnRecipeRow[] = [\n${rows(recipeRows)}\n];\n`);

// ---- achievements and quests
const ach = buildAchievements(BRANCHES);
const groups = Object.entries(GROUPS).map(([id, g]) => ({ id, ...g }));
write('achievements.earn.data.ts', `import type { EarnAchievementRow } from './types';\n\nexport const EARN_ACHIEVEMENT_GROUPS: readonly { id: string; label: string; icon: string; blurb: string }[] = [\n${rows(groups)}\n];\n\nexport const EARN_ACHIEVEMENT_ROWS: readonly EarnAchievementRow[] = [\n${rows(ach)}\n];\n`);
const quests = buildQuests(nodes);
write('quests.earn.data.ts', `import type { EarnQuestRow } from './types';

/** The goal kinds a quest may use. All are latched. */
export const EARN_GOAL_KINDS: readonly string[] = ${lit(GOAL_KINDS)};
/** What a NEW earn world starts with (D9): logs for planks (2), a wood pickaxe (8) and a stone pickaxe (4), and coal for glass. */
export const EARN_BIRTH_KIT: Readonly<Record<string, number>> = ${lit(BIRTH_KIT)};
/** After the first hour the board opens one chain at a time, in this order. The first one is pinned for him. */
export const EARN_OPEN_ORDER: readonly string[] = ${lit(OPEN_ORDER)};
/** A first-hour quest must be reachable with a wood or stone pickaxe. */
export const EARN_STARTER_MAX_TIER = ${STARTER_MAX_TIER};
/** A first-hour \`have\` goal may name only these blocks (a new player reaches them with a wood or stone pickaxe, or crafts them). */
export const EARN_START_HAVE_OK: readonly string[] = ${lit([...START_HAVE_OK])};
/** The first hour needs this many logs: 8 planks (2 logs) + wood pickaxe (8) + stone pickaxe (4). The kit must cover it. */
export const EARN_FIRST_HOUR_LOGS = ${FIRST_HOUR_LOGS};

export const EARN_QUEST_ROWS: readonly EarnQuestRow[] = [\n${rows(quests)}\n];\n`);
console.log(`recipes ${recipeRows.length} (alt ${recipeRows.filter((r) => r.alt).length}), research ${nodes.length}, branches ${branchRows.length}, stickers ${ach.length}, quests ${quests.length}`);
