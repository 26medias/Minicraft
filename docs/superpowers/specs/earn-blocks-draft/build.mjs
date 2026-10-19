// Validate the earn-blocks design and write design.json.  Run: REPO_ROOT=<repo> node build.mjs
// Inputs (committed beside this file): data/free.json (the 381 block rows), data/abund.json (blocks per chunk written by worldgen v3, 3 seeds x 576 chunks).
// "Mined" means worldgen REALLY writes the block (abund.json), not that it is in WORLDGEN_BLOCKS: plain diamond and redstone ore are listed but never written.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecipes } from './recipes.mjs';
import { RESEARCH, BUILD_EXISTING, BRANCHES } from './research.mjs';
import { buildAchievements, GROUPS as AGROUPS } from './achievements.mjs';
import { buildQuests, GOAL_KINDS, BIRTH_KIT, OPEN_ORDER, STARTER_MAX_TIER, START_HAVE_OK, FIRST_HOUR_LOGS } from './quests.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.REPO_ROOT ?? resolve(HERE, '../../../..');
const rows = JSON.parse(readFileSync(`${HERE}/data/free.json`, 'utf8')).rows;
const abund = JSON.parse(readFileSync(`${HERE}/data/abund.json`, 'utf8'));
const byName = new Map(rows.map((r) => [r.name, r]));
const problems = [];
const bad = (m) => problems.push(m);
const isInt = (v) => Number.isInteger(v);

const WORLDGEN = readFileSync(`${REPO}/src/data/crafting.data.ts`, 'utf8')
	.match(/WORLDGEN_BLOCKS[\s\S]*?\]\);/)[0].match(/'([a-z_]+)'/g).map((s) => s.slice(1, -1));
const GENERATED = new Set(Object.keys(abund).filter((k) => abund[k].some((v) => v > 0)));
const neverGenerated = WORLDGEN.filter((n) => !GENERATED.has(n));
const RAW = new Set(WORLDGEN.filter((n) => GENERATED.has(n)));
const KEEP = new Set(['tnt', 'big_tnt', 'mega_tnt', 'slime_pad', 'launch_pad', 'fireworks', 'tunnel_tnt', 'block_bomb', 'flatten_tnt', 'lake_tnt', 'treasure_block']);
// Listed as worldgen but never written, and nothing in this design needs them. They stay unobtainable and are hidden from the Block Book.
// PINNED: the four names are the whole list. If worldgen starts to write one, or stops writing another, this fails and a person decides.
const EXPECTED_NEVER = ['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore'];
if ([...neverGenerated].sort().join() !== [...EXPECTED_NEVER].sort().join()) bad(`worldgen never-written list changed: got ${neverGenerated.join(',') || '(none)'}, expected ${EXPECTED_NEVER.join(',')}`);
const EXPECTED_ROOTS = ['stone_cut', 'work_tools', 'wood_strip'];
const STUDY = new Set(['crafting_table', 'furnace', 'loom', 'smithing_table']);
const TREASURE = 'treasure_block';

const recipes = buildRecipes();
const nodes = RESEARCH.map(([id, label, branch, requires, needs, icon, line]) => ({ id, label, branch, requires, needs, icon, line }));
const nodeById = new Map(nodes.map((n) => [n.id, n]));
if (nodeById.size !== nodes.length) bad(`duplicate research ids: ${nodes.map((n) => n.id).filter((id, i, a) => a.indexOf(id) !== i).join(',')}`);
const paidCards = nodes.filter((n) => n.needs.length > 0).length;
const rootIds = nodes.filter((n) => n.needs.length === 0).map((n) => n.id);
if ([...rootIds].sort().join() !== [...EXPECTED_ROOTS].sort().join()) bad(`free root cards changed: got ${rootIds.join(',')}, expected ${EXPECTED_ROOTS.join(',')} (the start kit, the gift and the first sticker depend on them)`);

// ---- need lists: shape and size
const checkNeeds = (who, needs, allowEmpty) => {
	if (!Array.isArray(needs) || (!allowEmpty && needs.length === 0)) bad(`${who}: needs is empty (a free block for ever)`);
	for (const nd of needs ?? []) {
		if (!Array.isArray(nd.any) || nd.any.length === 0) bad(`${who}: a need has no names`);
		if (!isInt(nd.n) || nd.n < 1) bad(`${who}: need count ${nd.n} is not an integer >= 1`);
		for (const a of nd.any ?? []) {
			if (a === TREASURE) bad(`${who}: ${TREASURE} can never be an ingredient`);
			if (!byName.has(a)) bad(`${who}: ${a} is not a block`);
		}
	}
};

// ---- research graph: names, DAG, closure
for (const n of nodes) {
	if (n.needs.length === 0 && n.requires.length) bad(`node ${n.id}: free (no cost) but has parents`);
	if (!BRANCHES[n.branch]) bad(`node ${n.id}: bad branch`);
	for (const r of n.requires) if (!nodeById.has(r)) bad(`node ${n.id}: unknown requires ${r}`);
	if (!byName.has(n.icon)) bad(`node ${n.id}: icon ${n.icon} is not a block`);
	checkNeeds(`node ${n.id}`, n.needs, true);
}
const closure = new Map();
const visiting = new Set();
function anc(id) {
	if (closure.has(id)) return closure.get(id);
	if (visiting.has(id)) { bad(`research cycle at ${id}`); return new Set(); }
	visiting.add(id);
	const s = new Set();
	for (const r of nodeById.get(id)?.requires ?? []) { s.add(r); for (const x of anc(r)) s.add(x); }
	visiting.delete(id);
	closure.set(id, s);
	return s;
}
nodes.forEach((n) => anc(n.id));

// ---- recipes
const recipesOf = new Map();
for (const r of recipes) {
	if (!byName.has(r.out)) bad(`recipe out ${r.out}: not a block`);
	if (r.out === TREASURE) bad(`recipe ${r.out}: ${TREASURE} is never crafted`);
	if (!isInt(r.n) || r.n < 1) bad(`recipe ${r.out}: output count ${r.n} is not an integer >= 1`);
	if (r.rs && !nodeById.has(r.rs)) bad(`recipe ${r.out}: unknown research ${r.rs}`);
	checkNeeds(`recipe ${r.out}`, r.needs, false);
	if (RAW.has(r.out) && !r.alt) bad(`recipe ${r.out}: output is mined but the row is not marked alt`);
	(recipesOf.get(r.out) ?? recipesOf.set(r.out, []).get(r.out)).push(r);
}
const free = rows.filter((b) => !b.counted && !b.crafted && !KEEP.has(b.name));
const missing = free.filter((b) => !recipesOf.has(b.name)).map((b) => b.name);
if (missing.length) bad(`no recipe for ${missing.length} free blocks: ${missing.join(', ')}`);
for (const [out, rs] of recipesOf) if (rs.filter((x) => !x.alt).length > 1) bad(`${out}: more than one primary recipe`);
const extra = [...recipesOf.keys()].filter((o) => !free.some((b) => b.name === o) && !RAW.has(o));
if (extra.length) bad(`recipes for blocks that are not free and not mined: ${extra.join(', ')}`);

// ---- obtainable(name, allowed): mined, or a recipe whose research is in `allowed` and whose every ingredient has an obtainable option
function makeObtainable(allowed) {
	const memo = new Map();
	const stack = new Set();
	const can = (name) => {
		if (RAW.has(name) || KEEP.has(name)) return true;
		if (memo.has(name)) return memo.get(name);
		if (stack.has(name)) return false;
		stack.add(name);
		let ok = false;
		for (const r of recipesOf.get(name) ?? []) {
			if (r.rs && !allowed.has(r.rs)) continue;
			if (r.needs.every((nd) => nd.any.some(can))) { ok = true; break; }
		}
		stack.delete(name);
		memo.set(name, ok);
		return ok;
	};
	return can;
}
for (const r of recipes) {
	const allowed = new Set(r.rs ? [r.rs, ...anc(r.rs)] : []);
	const can = makeObtainable(allowed);
	for (const nd of r.needs) if (!nd.any.some(can)) bad(`recipe ${r.out} (${r.rs}): ingredient ${nd.any.join('|')} is not makeable from its own ancestors`);
}
for (const n of nodes) {
	const can = makeObtainable(new Set(anc(n.id)));
	for (const nd of n.needs) if (!nd.any.some(can)) bad(`node ${n.id}: cost ${nd.any.join('|')} is not makeable from its ancestors`);
}
const unlocks = new Map(nodes.map((n) => [n.id, []]));
for (const r of recipes) if (!r.alt && r.rs && unlocks.has(r.rs)) unlocks.get(r.rs).push(r.out);
for (const [id, u] of unlocks) if (u.length === 0) bad(`node ${id}: unlocks no recipe`);

// ---- recipe DAG over main rows (a mined name is a leaf)
const crafted = new Set(recipes.filter((r) => !RAW.has(r.out)).map((r) => r.out));
const color = new Map();
function dfs(name, path) {
	if (color.get(name) === 2) return;
	if (color.get(name) === 1) { bad(`recipe cycle: ${[...path, name].join(' > ')}`); return; }
	color.set(name, 1);
	for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt))
		for (const nd of r.needs) for (const a of nd.any) if (crafted.has(a) && !RAW.has(a)) dfs(a, [...path, name]);
	color.set(name, 2);
}
for (const o of crafted) dfs(o, []);
// ---- backup rows: a backup recipe for a MINED block must not need that block back (a free copy loop, such as stone > cobblestone > stone).
// mayAnc(name) = mined names that making `name` COULD use through ANY option of any need.
const mayMemo = new Map();
function mayAnc(name, guard = new Set()) {
	if (RAW.has(name)) return new Set([name]);
	if (mayMemo.has(name)) return mayMemo.get(name);
	if (guard.has(name)) return new Set();
	guard.add(name);
	const s = new Set();
	for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt)) for (const nd of r.needs) for (const a of nd.any) mayAnc(a, guard).forEach((y) => s.add(y));
	guard.delete(name);
	mayMemo.set(name, s);
	return s;
}
// The dye rows (colored terracotta, terracotta, red sand) loop through an OPTIONAL pigment only, and each batch eats the terracotta it makes: not a free copy.
const ALT_LOOP_OK = new Set(['terracotta', 'red_sand', ...['orange', 'yellow', 'white', 'red', 'brown', 'light_gray'].map((c) => `${c}_terracotta`)]);
// reqAnc(name) = mined names that making `name` REQUIRES (for an any-of need: only what every option requires).
const reqMemo = new Map();
function reqAnc(name, guard = new Set()) {
	if (RAW.has(name)) return new Set([name]);
	if (reqMemo.has(name)) return reqMemo.get(name);
	if (guard.has(name)) return new Set();
	guard.add(name);
	const mains = (recipesOf.get(name) ?? []).filter((x) => !x.alt);
	let best = null;
	for (const r of mains) {
		const s = new Set();
		for (const nd of r.needs) {
			const sets = nd.any.map((a) => reqAnc(a, guard));
			const inter = sets.reduce((acc, x) => new Set([...acc].filter((y) => x.has(y))));
			inter.forEach((y) => s.add(y));
		}
		best = best ? new Set([...best].filter((y) => s.has(y))) : s;
	}
	guard.delete(name);
	const res = best ?? new Set();
	reqMemo.set(name, res);
	return res;
}
for (const r of recipes.filter((x) => x.alt))
	for (const nd of r.needs) for (const a of nd.any) {
		if (reqAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which needs ${r.out} (a free copy loop)`);
		else if (!ALT_LOOP_OK.has(r.out) && mayAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which can come from ${r.out} through an any-of step (a free copy loop)`);
	}

// ---- achievements
const achievements = buildAchievements(BRANCHES);
const AKINDS = ['pickaxe', 'branch', 'scholar', 'collect', 'variety', 'counter', 'made'];
const STATS = ['placed', 'mined', 'crafted'];
const aIds = new Set();
const canAny = makeObtainable(new Set(nodes.map((n) => n.id))); // with every card learned
const obtainable = (b) => RAW.has(b) || KEEP.has(b) || canAny(b);
for (const a of achievements) {
	if (aIds.has(a.id)) bad(`achievement ${a.id}: duplicate id`);
	aIds.add(a.id);
	if (!byName.has(a.icon)) bad(`achievement ${a.id}: icon ${a.icon} is not a block`);
	const r = a.rule;
	if (!AKINDS.includes(r.kind)) { bad(`achievement ${a.id}: unknown rule kind ${r.kind}`); continue; }
	if (r.kind === 'collect') {
		if (!Array.isArray(r.blocks) || r.blocks.length === 0) bad(`achievement ${a.id}: collect has no blocks`);
		for (const entry of r.blocks ?? []) {
			const group = Array.isArray(entry) ? entry : [entry];
			for (const b of group) {
				if (b === TREASURE) bad(`achievement ${a.id}: ${TREASURE} cannot be collected`);
				if (!byName.has(b)) bad(`achievement ${a.id}: ${b} is not a block`);
			}
			if (!group.some(obtainable)) bad(`achievement ${a.id}: none of ${group.join('|')} can be had (not written by worldgen, no recipe)`);
		}
	}
	if (/^(Make|Bake) /.test(a.line) && r.kind !== 'made') bad(`achievement ${a.id}: its line says "${a.line}" but its rule is ${r.kind}, not made (a mined or gifted block would earn it)`);
	if (r.kind === 'made') {
		if (!byName.has(r.block)) bad(`achievement ${a.id}: ${r.block} is not a block`);
		else if (RAW.has(r.block) || !recipesOf.has(r.block)) bad(`achievement ${a.id}: made ${r.block}, but it is not crafted`);
	}
	if (r.kind === 'branch' && !nodes.some((n) => n.branch === r.branch)) bad(`achievement ${a.id}: branch ${r.branch} has no cards`);
	if (r.kind === 'variety' && (!isInt(r.n) || r.n < 1 || r.n > rows.length)) bad(`achievement ${a.id}: variety ${r.n} is not in 1..${rows.length}`);
	if (r.kind === 'pickaxe' && !(isInt(r.tier) && r.tier >= 1 && r.tier <= 7)) bad(`achievement ${a.id}: pickaxe tier ${r.tier} is not in 1..7`);
	if (r.kind === 'scholar' && !(r.n === 'all' || (isInt(r.n) && r.n >= 1 && r.n <= paidCards))) bad(`achievement ${a.id}: scholar n ${r.n} is not in 1..${paidCards} or 'all'`);
	if (r.kind === 'counter' && !(STATS.includes(r.stat) && isInt(r.n) && r.n >= 1)) bad(`achievement ${a.id}: counter ${r.stat} ${r.n} is not valid`);
}

// ---- quests
const quests = buildQuests(nodes);
const qById = new Map(quests.map((q) => [q.id, q]));
const roots = new Set(nodes.filter((n) => n.needs.length === 0).map((n) => n.id));
const qIds = new Set();
for (const q of quests) {
	if (qIds.has(q.id)) bad(`quest ${q.id}: duplicate id`);
	qIds.add(q.id);
	if (!byName.has(q.icon)) bad(`quest ${q.id}: icon ${q.icon} is not a block`);
	if (!Array.isArray(q.goal) || q.goal.length === 0) bad(`quest ${q.id}: no goal`);
	for (const a of q.after) if (!qById.has(a)) bad(`quest ${q.id}: unknown after ${a}`);
}
// Releases: R1 quests use only state the game already saves; made/mined need the R2 counters. An R1 quest never waits for an R2 quest (the board would stall).
for (const q of quests) {
	if (!['R1', 'R2'].includes(q.release)) bad(`quest ${q.id}: release ${q.release} is not R1 or R2`);
	const needsCounter = q.goal.some((g) => g.kind === 'made' || g.kind === 'mined');
	if (needsCounter && q.release !== 'R2') bad(`quest ${q.id}: uses a counter goal but is tagged ${q.release}, not R2`);
	if (q.release === 'R1') for (const a of q.after) if (qById.get(a)?.release === 'R2') bad(`quest ${q.id}: is R1 but waits for the R2 quest ${a} (the board would stall in R1)`);
}
if (!((BIRTH_KIT.oak_log ?? 0) >= FIRST_HOUR_LOGS)) bad(`start kit holds ${BIRTH_KIT.oak_log ?? 0} oak logs but the first hour needs ${FIRST_HOUR_LOGS}`);
for (const q of quests.filter((x) => x.group === 'start')) for (const g of q.goal) if (g.kind === 'have') for (const a of g.any) if (!START_HAVE_OK.has(a)) bad(`quest ${q.id}: first-hour goal names ${a}, which a new player cannot reach`);
// A quest must not be done at birth. Birth = BIRTH_KIT in the inventory, the three free roots learned, no pickaxe, empty counters.
for (const q of quests) for (const g of q.goal) {
	if (g.kind === 'have' && (g.any ?? []).reduce((sum, a) => sum + (BIRTH_KIT[a] ?? 0), 0) >= g.n) bad(`quest ${q.id}: already true at birth (the start kit holds ${g.any.join('|')}; an any-of goal adds the counts)`);
	if (g.kind === 'learn' && roots.has(g.research)) bad(`quest ${q.id}: learn ${g.research}, a free root card (already learned at birth)`);
	if (g.kind === 'mined' && g.n < 1) bad(`quest ${q.id}: mined n ${g.n}`);
	if (g.kind === 'pickaxe' && q.group === 'start' && g.tier > STARTER_MAX_TIER) bad(`quest ${q.id}: first-hour pickaxe tier ${g.tier} is above ${STARTER_MAX_TIER} (needs ore a new player cannot reach)`);
}
for (const q of quests) if (q.card !== undefined) {
	const learnGoals = q.goal.filter((g) => g.kind === 'learn').map((g) => g.research);
	if (learnGoals.length !== 1 || learnGoals[0] !== q.card) bad(`quest ${q.id}: card ${q.card} does not match its learn goal ${learnGoals.join(',')}`);
}
const EXPECTED_OPEN = ['stone', 'wood', 'work', 'garden', 'ice', 'metal'];
if (OPEN_ORDER.join() !== EXPECTED_OPEN.join()) bad(`OPEN_ORDER changed: got ${OPEN_ORDER.join(',')}, expected ${EXPECTED_OPEN.join(',')} (the first one is pinned for a new player)`);
// the board opens in OPEN_ORDER: each chain must exist, start after the first hour, and the first one must be pinnable at once
for (const c of OPEN_ORDER) if (!quests.some((q) => q.group === c)) bad(`OPEN_ORDER: no chain called ${c}`);
const firstOpen = quests.find((q) => q.group === OPEN_ORDER[0] && q.card);
if (!firstOpen || !firstOpen.after.includes('ob_glass')) bad(`OPEN_ORDER: the first chain (${OPEN_ORDER[0]}) does not start right after the first hour`);
const qColor = new Map();
(function () {
	const dfsq = (id, p) => {
		if (qColor.get(id) === 2) return;
		if (qColor.get(id) === 1) { bad(`quest cycle: ${[...p, id].join(' > ')}`); return; }
		qColor.set(id, 1);
		for (const a of qById.get(id)?.after ?? []) if (qById.has(a)) dfsq(a, [...p, id]);
		qColor.set(id, 2);
	};
	quests.forEach((q) => dfsq(q.id, []));
})();
// research known BEFORE a quest = roots + every `learn` goal on the quests it comes after (and their ancestors). Its own goal does not count.
const qLearned = (q) => {
	const s = new Set(roots);
	const seen = new Set();
	const walk = (x) => {
		if (!x || seen.has(x.id)) return;
		seen.add(x.id);
		for (const g of x.goal) if (g.kind === 'learn') { s.add(g.research); anc(g.research).forEach((c) => s.add(c)); }
		x.after.forEach((a) => walk(qById.get(a)));
	};
	q.after.forEach((a) => walk(qById.get(a)));
	return s;
};
for (const q of quests) {
	const learned = qLearned(q);
	const can = makeObtainable(new Set(learned));
	for (const g of q.goal) {
		if (!GOAL_KINDS.includes(g.kind)) { bad(`quest ${q.id}: unknown goal kind ${g.kind}`); continue; }
		if (g.kind === 'have') {
			if (!isInt(g.n) || g.n < 1 || g.n > 100) bad(`quest ${q.id}: have n ${g.n} is not in 1..100`);
			for (const a of g.any ?? []) { if (a === TREASURE) bad(`quest ${q.id}: ${TREASURE} cannot be a goal`); if (!byName.has(a)) bad(`quest ${q.id}: ${a} is not a block`); }
			if (!(g.any ?? []).some(can)) bad(`quest ${q.id}: ${(g.any ?? []).join('|')} is not makeable with the research learned before it`);
		}
		if (g.kind === 'made') {
			if (!byName.has(g.block)) bad(`quest ${q.id}: ${g.block} is not a block`);
			else if (RAW.has(g.block) || !recipesOf.has(g.block)) bad(`quest ${q.id}: made ${g.block}, but it is not crafted`);
			else if (!can(g.block)) bad(`quest ${q.id}: ${g.block} is not makeable with the research learned before it`);
		}
		if (g.kind === 'learn') {
			if (!nodeById.has(g.research)) bad(`quest ${q.id}: unknown research ${g.research}`);
			else { const need = [...anc(g.research)].filter((x) => !learned.has(x)); if (need.length) bad(`quest ${q.id}: learn ${g.research} but its parents are not learned before it: ${need.join(',')}`); }
		}
		if (g.kind === 'pickaxe' && !(isInt(g.tier) && g.tier >= 1 && g.tier <= 7)) bad(`quest ${q.id}: pickaxe tier ${g.tier} is not in 1..7`);
		if (g.kind === 'mined' && !(isInt(g.n) && g.n >= 1)) bad(`quest ${q.id}: mined n ${g.n} is not valid`);
	}
}

if (problems.length) { console.log(`PROBLEMS (${problems.length}):\n` + problems.join('\n')); process.exit(1); }

// ---- cost: mined blocks for one unit by the cheapest way, and crafting depth
const costMemo = new Map();
function cost(name) {
	if (RAW.has(name) || KEEP.has(name)) return { raw: 1, depth: 0, list: { [name]: 1 } };
	if (costMemo.has(name)) return costMemo.get(name);
	let best = null;
	for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt)) {
		let raw = 0, depth = 0; const list = {};
		for (const nd of r.needs) {
			const opts = nd.any.map((a) => ({ a, c: cost(a) })).sort((x, y) => x.c.raw - y.c.raw);
			const o = opts[0];
			raw += (nd.n * o.c.raw) / r.n;
			depth = Math.max(depth, o.c.depth + 1);
			for (const [k, v] of Object.entries(o.c.list)) list[k] = (list[k] ?? 0) + (nd.n * v) / r.n;
		}
		if (!best || raw < best.raw) best = { raw, depth, list };
	}
	costMemo.set(name, best ?? { raw: 999, depth: 9, list: {} });
	return costMemo.get(name);
}
const out = recipes.map((r) => {
	const c = cost(r.out);
	const b = byName.get(r.out);
	return { out: r.out, label: b.label, group: b.group, id: b.id, n: r.n, needs: r.needs, rs: r.rs, alt: !!r.alt, raw: Math.round(c.raw * 10) / 10, depth: c.depth, rawList: c.list };
});
const rare = {};
for (const name of Object.keys(abund)) rare[name] = abund[name].reduce((a, b) => a + b, 0) / 3;
const scarce = new Set(['emerald_ore', 'amethyst_block', 'budding_amethyst', 'acacia_log', 'cherry_log']);
const heavyScarce = out.filter((r) => !r.alt && Object.entries(r.rawList).some(([k, v]) => scarce.has(k) && v > 3)).map((r) => `${r.out}:${Object.entries(r.rawList).filter(([k]) => scarce.has(k)).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(',')}`);
const kinds = (n) => new Set(n.needs.map((x) => x.any.join('|'))).size;
const stats = {
	freeBlocks: free.length,
	recipes: out.length,
	primary: out.filter((r) => !r.alt).length,
	alt: out.filter((r) => r.alt).length,
	research: nodes.length,
	paidCards,
	startRecipes: out.filter((r) => !r.rs).length,
	freeRoots: nodes.filter((n) => n.needs.length === 0).map((n) => n.id),
	startPlusRoots: out.filter((r) => !r.rs || nodes.find((n) => n.id === r.rs).needs.length === 0).length,
	achievements: achievements.length,
	achievementsNeedNewState: achievements.filter((a) => a.rule.kind === 'counter').length,
	quests: quests.length,
	maxDepth: Math.max(...out.map((r) => r.depth)),
	rawMedian: out.map((r) => r.raw).sort((a, b) => a - b)[Math.floor(out.length / 2)],
	rawMax: Math.max(...out.map((r) => r.raw)),
	cardsWith3to5Kinds: nodes.filter((n) => n.needs.length && kinds(n) >= 3 && kinds(n) <= 5).length,
	cardsWithCraftedCost: nodes.filter((n) => n.needs.some((x) => x.any.every((a) => !RAW.has(a) && !STUDY.has(a)))).length,
	cardsWith3to5RawKinds: nodes.filter((n) => { const k = new Set(n.needs.filter((x) => x.any.some((a) => RAW.has(a))).map((x) => x.any.join('|'))).size; return n.needs.length && k >= 3 && k <= 5; }).length,
	cardsWith3to5MinedKinds: nodes.filter((n) => { const k = new Set(n.needs.filter((x) => !x.any.every((a) => STUDY.has(a))).map((x) => x.any.join('|'))).size; return n.needs.length && k >= 3 && k <= 5; }).length,
	cardsWithBigStack: nodes.filter((n) => n.needs.some((x) => x.n >= 16)).length,
	neverGenerated,
	heavyScarce,
};
const design = {
	stats,
	branches: BRANCHES,
	nodes: nodes.map((n) => ({ ...n, free: n.needs.length === 0, closure: [...anc(n.id)], unlocks: unlocks.get(n.id) })),
	achievements, agroups: AGROUPS, quests,
	build: BUILD_EXISTING.map(([id, label, branch, requires, icon, line]) => ({ id, label, branch, requires, icon, line })),
	recipes: out,
	raw: [...RAW],
	abund: rare,
};
if (!process.env.NO_WRITE) writeFileSync(`${HERE}/design.json`, JSON.stringify(design));
console.log(JSON.stringify(stats, null, 1));
console.log('VALID: no problems');
