// Validate the design and write design.json. Run: node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { buildRecipes } from './recipes.mjs';
import { RESEARCH, BUILD_EXISTING, BRANCHES } from './research.mjs';
import { buildAchievements, GROUPS as AGROUPS } from './achievements.mjs';
import { buildQuests } from './quests.mjs';

const SCR = '/tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad';
const rows = JSON.parse(readFileSync(`${SCR}/free.json`, 'utf8')).rows;
const abund = JSON.parse(readFileSync(`${SCR}/abund.json`, 'utf8'));
const byName = new Map(rows.map((r) => [r.name, r]));
const problems = [];
const bad = (m) => problems.push(m);

// Raw = blocks the world writes (mined). Read from the real list: counted rows that are not crafted-only and not a pack block.
const WORLDGEN = readFileSync('/home/julien/Projects/Minicraft/src/data/crafting.data.ts', 'utf8')
	.match(/WORLDGEN_BLOCKS[\s\S]*?\]\);/)[0].match(/'([a-z_]+)'/g).map((s) => s.slice(1, -1));
const RAW = new Set(WORLDGEN);
// Blocks that exist today and are crafted already (kept as they are, not part of this design).
const KEEP = new Set(['tnt', 'big_tnt', 'mega_tnt', 'slime_pad', 'launch_pad', 'fireworks', 'tunnel_tnt', 'block_bomb', 'flatten_tnt', 'lake_tnt', 'treasure_block']);

const recipes = buildRecipes();
const nodes = RESEARCH.map(([id, label, branch, requires, needs, icon, line]) => ({ id, label, branch, requires, needs, icon, line }));
const nodeById = new Map(nodes.map((n) => [n.id, n]));

// ---- research graph: names, DAG, closure
for (const n of nodes) if (n.needs.length === 0 && n.requires.length) bad(`node ${n.id}: free (no cost) but has parents`);
for (const n of nodes) {
	if (!BRANCHES[n.branch]) bad(`node ${n.id}: bad branch`);
	for (const r of n.requires) if (!nodeById.has(r)) bad(`node ${n.id}: unknown requires ${r}`);
	if (!byName.has(n.icon)) bad(`node ${n.id}: icon ${n.icon} is not a block`);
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

// ---- recipes: names, one primary recipe per free block, research ids exist
const recipesOf = new Map();
for (const r of recipes) {
	if (!byName.has(r.out)) bad(`recipe out ${r.out}: not a block`);
	if (r.rs && !nodeById.has(r.rs)) bad(`recipe ${r.out}: unknown research ${r.rs}`);
	for (const nd of r.needs) for (const a of nd.any) if (!byName.has(a)) bad(`recipe ${r.out}: ingredient ${a} is not a block`);
	if (RAW.has(r.out) && !r.alt) bad(`recipe ${r.out}: output is mined but the row is not marked alt`);
	(recipesOf.get(r.out) ?? recipesOf.set(r.out, []).get(r.out)).push(r);
}
const free = rows.filter((b) => !b.counted && !b.crafted && !KEEP.has(b.name));
const missing = free.filter((b) => !recipesOf.has(b.name)).map((b) => b.name);
if (missing.length) bad(`no recipe for ${missing.length} free blocks: ${missing.join(', ')}`);
for (const [out, rs] of recipesOf) if (rs.filter((x) => !x.alt).length > 1) bad(`${out}: more than one primary recipe`);
const extra = [...recipesOf.keys()].filter((o) => !free.some((b) => b.name === o) && !RAW.has(o));
if (extra.length) bad(`recipes for blocks that are not free and not mined: ${extra.join(', ')}`);

// ---- obtainable(name, allowed): raw, or a recipe whose research is in `allowed` and whose every ingredient has an obtainable option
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
// every recipe works for a player who has exactly the ancestors of its research (plus itself)
for (const r of recipes) {
	const allowed = new Set(r.rs ? [r.rs, ...anc(r.rs)] : []);
	const can = makeObtainable(allowed);
	for (const nd of r.needs) if (!nd.any.some(can)) bad(`recipe ${r.out} (${r.rs}): ingredient ${nd.any.join('|')} is not makeable from its own ancestors`);
}
// every research cost works for a player who has the node's ancestors only
for (const n of nodes) {
	const can = makeObtainable(new Set(anc(n.id)));
	for (const nd of n.needs) {
		if (!nd.any.every((a) => byName.has(a))) bad(`node ${n.id}: bad name in ${nd.any}`);
		if (!nd.any.some(can)) bad(`node ${n.id}: cost ${nd.any.join('|')} is not makeable from its ancestors`);
	}
}
// every research unlocks something; every research id used is reachable (tree connected from a root)
const unlocks = new Map(nodes.map((n) => [n.id, []]));
for (const r of recipes) if (r.rs && unlocks.has(r.rs)) unlocks.get(r.rs).push(r.out);
for (const [id, u] of unlocks) if (u.length === 0) bad(`node ${id}: unlocks no recipe`);

// ---- recipe DAG on crafted names (raw names are leaves)
const crafted = new Set(recipes.filter((r) => !RAW.has(r.out) || false).map((r) => r.out));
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


// ---- achievements and quests: names exist, every collected block can be had, every quest can be done, quest graph is a DAG
const achievements = buildAchievements(BRANCHES);
const aIds = new Set();
for (const a of achievements) {
	if (aIds.has(a.id)) bad(`achievement ${a.id}: duplicate id`); aIds.add(a.id);
	if (!byName.has(a.icon)) bad(`achievement ${a.id}: icon ${a.icon} is not a block`);
	const r = a.rule;
	if (r.kind === 'collect') for (const b of r.blocks) {
		if (!byName.has(b)) bad(`achievement ${a.id}: ${b} is not a block`);
		else if (!RAW.has(b) && !KEEP.has(b) && !recipesOf.has(b)) bad(`achievement ${a.id}: ${b} cannot be had (no recipe, not mined)`);
	}
	if (r.kind === 'branch' && !nodes.some((n) => n.branch === r.branch)) bad(`achievement ${a.id}: branch ${r.branch} has no cards`);
	if (r.kind === 'variety' && r.n > rows.length) bad(`achievement ${a.id}: variety ${r.n} > ${rows.length} blocks`);
}
const quests = buildQuests(nodes);
const qById = new Map(quests.map((q) => [q.id, q]));
const roots = new Set(nodes.filter((n) => n.needs.length === 0).map((n) => n.id));
for (const q of quests) {
	if (!byName.has(q.icon)) bad(`quest ${q.id}: icon ${q.icon} is not a block`);
	for (const a of q.after) if (!qById.has(a)) bad(`quest ${q.id}: unknown after ${a}`);
}
const qColor = new Map();
(function () { const dfsq = (id, p) => { if (qColor.get(id) === 2) return; if (qColor.get(id) === 1) { bad(`quest cycle: ${[...p, id].join(' > ')}`); return; } qColor.set(id, 1); for (const a of qById.get(id)?.after ?? []) dfsq(a, [...p, id]); qColor.set(id, 2); }; quests.forEach((q) => dfsq(q.id, [])); })();
// can a quest be done? research known BEFORE it = roots + every `learn` goal on the quests it comes after (and their ancestors). Its own goal does not count.
const qLearned = (q) => { const s = new Set(roots); const seen = new Set(); const walk = (x) => { if (seen.has(x.id)) return; seen.add(x.id); for (const g of x.goal) if (g.kind === 'learn') { s.add(g.research); anc(g.research).forEach((c) => s.add(c)); } x.after.forEach((a) => walk(qById.get(a))); }; q.after.forEach((a) => walk(qById.get(a))); return s; };
for (const q of quests) {
	const learned = qLearned(q);
	const can = makeObtainable(new Set(learned));
	for (const g of q.goal) {
		if (g.kind === 'have') { if (!g.any.some((a) => byName.has(a))) bad(`quest ${q.id}: bad names ${g.any}`); else if (!g.any.some(can)) bad(`quest ${q.id}: ${g.any.join('|')} is not makeable with the research learned before it`); }
		if (g.kind === 'learn') { if (!nodeById.has(g.research)) bad(`quest ${q.id}: unknown research ${g.research}`); else { const need = [...anc(g.research)].filter((x) => !learned.has(x)); if (need.length) bad(`quest ${q.id}: learn ${g.research} but its parents are not learned before it: ${need.join(',')}`); } }
	}
}

if (problems.length) { console.log(`PROBLEMS (${problems.length}):\n` + problems.join('\n')); process.exit(1); }

// ---- cost: raw blocks for one unit by the cheapest way, and crafting depth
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

// ---- scarce raw check: how much of a recipe's raw cost sits on blocks that are rare in the world sample
const rare = {};
for (const name of Object.keys(abund)) rare[name] = abund[name].reduce((a, b) => a + b, 0) / 3;
const scarce = new Set(['emerald_ore', 'deepslate_emerald_ore', 'amethyst_block', 'budding_amethyst', 'acacia_log', 'cherry_log']);
const heavyScarce = out.filter((r) => !r.alt && Object.entries(r.rawList).some(([k, v]) => scarce.has(k) && v > 3)).map((r) => `${r.out}:${Object.entries(r.rawList).filter(([k]) => scarce.has(k)).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(',')}`);

const byGroup = {};
for (const r of out) (byGroup[r.rs ?? 'start'] ??= []).push(r.out);
const stats = {
	freeBlocks: free.length,
	recipes: out.length,
	primary: out.filter((r) => !r.alt).length,
	alt: out.filter((r) => r.alt).length,
	research: nodes.length,
	startRecipes: out.filter((r) => !r.rs).length,
	freeRoots: nodes.filter((n) => n.needs.length === 0).map((n) => n.id),
	startPlusRoots: out.filter((r) => !r.rs || nodes.find((n) => n.id === r.rs).needs.length === 0).length,
	achievements: achievements.length,
	achievementsNeedNewState: achievements.filter((a) => a.rule.kind === 'counter').length,
	quests: quests.length,
	maxDepth: Math.max(...out.map((r) => r.depth)),
	rawMedian: out.map((r) => r.raw).sort((a, b) => a - b)[Math.floor(out.length / 2)],
	rawMax: Math.max(...out.map((r) => r.raw)),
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
writeFileSync(`${SCR}/design/design.json`, JSON.stringify(design));
console.log(JSON.stringify(stats, null, 1));
console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.join('\n') : 'VALID: no problems');
