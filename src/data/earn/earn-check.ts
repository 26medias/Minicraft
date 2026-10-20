import type { Ingredient } from '../recipes.data';
import type { EarnAchievementRow, EarnBranchRow, EarnQuestRow, EarnRecipeRow, EarnResearchRow } from './types';
import { EARN_STATION_BLOCKS } from './rule';

export type EarnDesign = {
	recipes: EarnRecipeRow[];
	research: EarnResearchRow[];
	branches: EarnBranchRow[];
	achievements: EarnAchievementRow[];
	/** The ids of the sticker groups (`EARN_ACHIEVEMENT_GROUPS`). */
	achievementGroups: string[];
	quests: EarnQuestRow[];
	goalKinds: string[];
	birthKit: Record<string, number>;
	openOrder: string[];
	starterMaxTier: number;
	startHaveOk: string[];
	firstHourLogs: number;
};
/** The catalog and worldgen facts the checker reads. */
export type EarnWorldInput = {
	/** The 380 earn-counted blocks: `counted` is the old 66-block rule, `crafted` is CRAFTED_ONLY. */
	rows: { name: string; counted: boolean; crafted: boolean }[];
	/** WORLDGEN_BLOCKS */
	worldgen: readonly string[];
	/** What worldgen really writes. */
	generated: ReadonlySet<string>;
};
export type EarnCheckStats = {
	freeBlocks: number; recipes: number; primary: number; alt: number; research: number; paidCards: number; startRecipes: number;
	freeRoots: string[]; achievements: number; quests: number;
	cardsWith3to5Kinds: number; cardsWith3to5MinedKinds: number; cardsWith3to5RawKinds: number; cardsWithCraftedCost: number; cardsWithBigStack: number;
	neverGenerated: string[];
};

/** Free by design or already counted, and never given a recipe by this design. */
const KEEP = new Set(['tnt', 'big_tnt', 'mega_tnt', 'slime_pad', 'launch_pad', 'fireworks', 'tunnel_tnt', 'block_bomb', 'flatten_tnt', 'lake_tnt', 'treasure_block']);
// Listed as worldgen but never written, and nothing in this design needs them. They stay unobtainable and are hidden from the Block Book.
// PINNED: the four names are the whole list. If worldgen starts to write one, or stops writing another, this fails and a person decides.
const EXPECTED_NEVER = ['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore'];
const EXPECTED_ROOTS = ['stone_cut', 'work_tools', 'wood_strip'];
const EXPECTED_OPEN = ['stone', 'wood', 'work', 'garden', 'ice', 'metal'];
const STUDY: ReadonlySet<string> = new Set(EARN_STATION_BLOCKS);
const TREASURE = 'treasure_block';
// A quest chain is a branch id, or one of these (the first hour, the goals chain, and the gold chain that follows the metal one).
const QUEST_GROUPS_EXTRA = ['start', 'goals', 'gold'];
const AKINDS = ['pickaxe', 'branch', 'scholar', 'collect', 'variety', 'counter', 'made'];
const STATS = ['placed', 'mined', 'crafted'];
// The dye rows (colored terracotta, terracotta, red sand) loop through an OPTIONAL pigment only, and each batch eats the terracotta it makes: not a free copy.
const ALT_LOOP_OK = new Set(['terracotta', 'red_sand', ...['orange', 'yellow', 'white', 'red', 'brown', 'light_gray'].map((c) => `${c}_terracotta`)]);

/** A rule or goal as the checker reads it: a typo in `kind` must be reported, not crash, so the fields are loose here. */
type LooseRule = { kind: string; blocks?: (string | string[])[]; block?: string; branch?: string; n?: number | string; tier?: number; stat?: string };
type LooseGoal = { kind: string; any?: string[]; n?: number; block?: string; research?: string; tier?: number };

export function checkEarnDesign(d: EarnDesign, w: EarnWorldInput): { problems: string[]; stats: EarnCheckStats | null } {
	const problems: string[] = [];
	const bad = (m: string): void => { problems.push(m); };
	const isInt = (v: unknown): v is number => Number.isInteger(v);
	const byName = new Set(w.rows.map((r) => r.name));
	const GENERATED = w.generated;
	const neverGenerated = w.worldgen.filter((n) => !GENERATED.has(n));
	const RAW = new Set(w.worldgen.filter((n) => GENERATED.has(n)));
	if ([...neverGenerated].sort().join() !== [...EXPECTED_NEVER].sort().join()) bad(`worldgen never-written list changed: got ${neverGenerated.join(',') || '(none)'}, expected ${EXPECTED_NEVER.join(',')}`);

	const recipes = d.recipes;
	const nodes = d.research;
	const nodeById = new Map(nodes.map((n) => [n.id, n]));
	if (nodeById.size !== nodes.length) bad(`duplicate research ids: ${nodes.map((n) => n.id).filter((id, i, a) => a.indexOf(id) !== i).join(',')}`);
	const paidCards = nodes.filter((n) => n.needs.length > 0).length;
	const rootIds = nodes.filter((n) => n.needs.length === 0).map((n) => n.id);
	if ([...rootIds].sort().join() !== [...EXPECTED_ROOTS].sort().join()) bad(`free root cards changed: got ${rootIds.join(',')}, expected ${EXPECTED_ROOTS.join(',')} (the start kit, the gift and the first sticker depend on them)`);

	const branchIds = d.branches.map((b) => b.id);
	if (new Set(branchIds).size !== branchIds.length) bad(`duplicate branch ids: ${branchIds.filter((id, i, a) => a.indexOf(id) !== i).join(',')}`);
	for (const b of d.branches) if (!nodes.some((n) => n.branch === b.id)) bad(`branch ${b.id}: has no research card (an empty tab)`);

	// ---- need lists: shape and size
	const checkNeeds = (who: string, needs: Ingredient[] | undefined, allowEmpty: boolean): void => {
		if (!Array.isArray(needs) || (!allowEmpty && needs.length === 0)) bad(`${who}: needs is empty (a free block for ever)`);
		const seenNeeds = new Set<string>();
		for (const nd of needs ?? []) {
			if (!Array.isArray(nd.anyOf) || nd.anyOf.length === 0) bad(`${who}: a need has no names`);
			if (Array.isArray(nd.anyOf)) {
				const key = [...nd.anyOf].sort().join('|');
				if (seenNeeds.has(key)) bad(`${who}: the same need twice (${key})`);
				seenNeeds.add(key);
			}
			if (!isInt(nd.count) || nd.count < 1) bad(`${who}: need count ${nd.count} is not an integer >= 1`);
			if (isInt(nd.count) && nd.count > 64) bad(`${who}: need count ${nd.count} is above 64`);
			for (const a of nd.anyOf ?? []) {
				if (a === TREASURE) bad(`${who}: ${TREASURE} can never be an ingredient`);
				if (!byName.has(a)) bad(`${who}: ${a} is not a block`);
			}
		}
	};

	// ---- research graph: names, DAG, closure
	for (const n of nodes) {
		if (n.needs.length === 0 && n.requires.length) bad(`node ${n.id}: free (no cost) but has parents`);
		if (!d.branches.some((b) => b.id === n.branch)) bad(`node ${n.id}: bad branch`);
		if (!n.label?.trim() || !n.line?.trim()) bad(`node ${n.id}: empty label or line`);
		for (const r of n.requires) if (!nodeById.has(r)) bad(`node ${n.id}: unknown requires ${r}`);
		if (!byName.has(n.icon)) bad(`node ${n.id}: icon ${n.icon} is not a block`);
		checkNeeds(`node ${n.id}`, n.needs, true);
	}
	const closure = new Map<string, Set<string>>();
	const visiting = new Set<string>();
	function anc(id: string): Set<string> {
		const hit = closure.get(id);
		if (hit) return hit;
		if (visiting.has(id)) { bad(`research cycle at ${id}`); return new Set(); }
		visiting.add(id);
		const s = new Set<string>();
		for (const r of nodeById.get(id)?.requires ?? []) { s.add(r); for (const x of anc(r)) s.add(x); }
		visiting.delete(id);
		closure.set(id, s);
		return s;
	}
	nodes.forEach((n) => anc(n.id));

	// ---- recipes
	const recipesOf = new Map<string, EarnRecipeRow[]>();
	const recipeIds = new Set<string>();
	for (const r of recipes) {
		if (recipeIds.has(r.id)) bad(`recipe ${r.id}: duplicate id`);
		recipeIds.add(r.id);
		if (!d.branches.some((b) => b.id === r.branch)) bad(`recipe ${r.out}: bad branch ${r.branch}`);
		if (!byName.has(r.out)) bad(`recipe out ${r.out}: not a block`);
		if (r.out === TREASURE) bad(`recipe ${r.out}: ${TREASURE} is never crafted`);
		if (!isInt(r.count) || r.count < 1) bad(`recipe ${r.out}: output count ${r.count} is not an integer >= 1`);
		if (isInt(r.count) && r.count > 64) bad(`recipe ${r.out}: output count ${r.count} is above 64`);
		if (r.research !== null && !nodeById.has(r.research)) bad(`recipe ${r.out}: unknown research ${r.research}`);
		checkNeeds(`recipe ${r.out}`, r.needs, false);
		if (RAW.has(r.out) && !r.alt) bad(`recipe ${r.out}: output is mined but the row is not marked alt`);
		const list = recipesOf.get(r.out) ?? [];
		list.push(r);
		recipesOf.set(r.out, list);
	}
	const free = w.rows.filter((b) => !b.counted && !b.crafted && !KEEP.has(b.name));
	const missing = free.filter((b) => !recipesOf.has(b.name)).map((b) => b.name);
	if (missing.length) bad(`no recipe for ${missing.length} free blocks: ${missing.join(', ')}`);
	for (const [out, rs] of recipesOf) if (rs.filter((x) => !x.alt).length > 1) bad(`${out}: more than one primary recipe`);
	const freeNames = new Set(free.map((b) => b.name));
	const extra = [...recipesOf.keys()].filter((o) => !freeNames.has(o) && !RAW.has(o));
	if (extra.length) bad(`recipes for blocks that are not free and not mined: ${extra.join(', ')}`);

	// ---- obtainable(name, allowed): mined, or a recipe whose research is in `allowed` and whose every ingredient has an obtainable option
	function makeObtainable(allowed: Set<string>): (name: string) => boolean {
		const memo = new Map<string, boolean>();
		const stack = new Set<string>();
		const can = (name: string): boolean => {
			if (RAW.has(name) || KEEP.has(name)) return true;
			const m = memo.get(name);
			if (m !== undefined) return m;
			if (stack.has(name)) return false;
			stack.add(name);
			let ok = false;
			for (const r of recipesOf.get(name) ?? []) {
				if (r.research && !allowed.has(r.research)) continue;
				if (r.needs.every((nd) => nd.anyOf.some(can))) { ok = true; break; }
			}
			stack.delete(name);
			memo.set(name, ok);
			return ok;
		};
		return can;
	}
	for (const r of recipes) {
		const allowed = new Set(r.research ? [r.research, ...anc(r.research)] : []);
		const can = makeObtainable(allowed);
		for (const nd of r.needs) if (!nd.anyOf.some(can)) bad(`recipe ${r.out} (${r.research}): ingredient ${nd.anyOf.join('|')} is not makeable from its own ancestors`);
	}
	for (const n of nodes) {
		const can = makeObtainable(new Set(anc(n.id)));
		for (const nd of n.needs) if (!nd.anyOf.some(can)) bad(`node ${n.id}: cost ${nd.anyOf.join('|')} is not makeable from its ancestors`);
	}
	const unlocks = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
	for (const r of recipes) if (!r.alt && r.research && unlocks.has(r.research)) unlocks.get(r.research)!.push(r.out);
	for (const [id, u] of unlocks) if (u.length === 0) bad(`node ${id}: unlocks no recipe`);

	// ---- recipe DAG over main rows (a mined name is a leaf)
	const crafted = new Set(recipes.filter((r) => !RAW.has(r.out)).map((r) => r.out));
	const color = new Map<string, number>();
	function dfs(name: string, path: string[]): void {
		if (color.get(name) === 2) return;
		if (color.get(name) === 1) { bad(`recipe cycle: ${[...path, name].join(' > ')}`); return; }
		color.set(name, 1);
		for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt))
			for (const nd of r.needs) for (const a of nd.anyOf) if (crafted.has(a) && !RAW.has(a)) dfs(a, [...path, name]);
		color.set(name, 2);
	}
	for (const o of crafted) dfs(o, []);

	// ---- backup rows: a backup recipe for a MINED block must not need that block back (a free copy loop, such as stone > cobblestone > stone).
	// mayAnc(name) = mined names that making `name` COULD use through ANY option of any need.
	const mayMemo = new Map<string, Set<string>>();
	function mayAnc(name: string, guard = new Set<string>()): Set<string> {
		if (RAW.has(name)) return new Set([name]);
		const hit = mayMemo.get(name);
		if (hit) return hit;
		if (guard.has(name)) return new Set();
		guard.add(name);
		const s = new Set<string>();
		for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt)) for (const nd of r.needs) for (const a of nd.anyOf) mayAnc(a, guard).forEach((y) => s.add(y));
		guard.delete(name);
		mayMemo.set(name, s);
		return s;
	}
	// reqAnc(name) = mined names that making `name` REQUIRES (for an any-of need: only what every option requires).
	const reqMemo = new Map<string, Set<string>>();
	function reqAnc(name: string, guard = new Set<string>()): Set<string> {
		if (RAW.has(name)) return new Set([name]);
		const hit = reqMemo.get(name);
		if (hit) return hit;
		if (guard.has(name)) return new Set();
		guard.add(name);
		const mains = (recipesOf.get(name) ?? []).filter((x) => !x.alt);
		let best: Set<string> | null = null;
		for (const r of mains) {
			const s = new Set<string>();
			for (const nd of r.needs) {
				if (nd.anyOf.length === 0) continue;
				const sets = nd.anyOf.map((a) => reqAnc(a, guard));
				const inter = sets.reduce((acc, x) => new Set([...acc].filter((y) => x.has(y))));
				inter.forEach((y) => s.add(y));
			}
			best = best ? new Set<string>([...(best as Set<string>)].filter((y: string) => s.has(y))) : s;
		}
		guard.delete(name);
		const res = best ?? new Set<string>();
		reqMemo.set(name, res);
		return res;
	}
	for (const r of recipes.filter((x) => x.alt))
		for (const nd of r.needs) for (const a of nd.anyOf) {
			if (reqAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which needs ${r.out} (a free copy loop)`);
			else if (!ALT_LOOP_OK.has(r.out) && mayAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which can come from ${r.out} through an any-of step (a free copy loop)`);
		}

	// ---- achievements
	const achievements = d.achievements;
	const aIds = new Set<string>();
	const canAny = makeObtainable(new Set(nodes.map((n) => n.id))); // with every card learned
	const obtainable = (b: string): boolean => RAW.has(b) || KEEP.has(b) || canAny(b);
	for (const a of achievements) {
		if (aIds.has(a.id)) bad(`achievement ${a.id}: duplicate id`);
		aIds.add(a.id);
		if (!byName.has(a.icon)) bad(`achievement ${a.id}: icon ${a.icon} is not a block`);
		if (!a.label?.trim() || !a.line?.trim()) bad(`achievement ${a.id}: empty label or line`);
		if (!d.achievementGroups.includes(a.group)) bad(`achievement ${a.id}: unknown group ${a.group}`);
		const r = a.rule as unknown as LooseRule;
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
			if (!byName.has(r.block ?? '')) bad(`achievement ${a.id}: ${r.block} is not a block`);
			else if (RAW.has(r.block!) || !recipesOf.has(r.block!)) bad(`achievement ${a.id}: made ${r.block}, but it is not crafted`);
		}
		if (r.kind === 'branch' && !nodes.some((n) => n.branch === r.branch)) bad(`achievement ${a.id}: branch ${r.branch} has no cards`);
		if (r.kind === 'variety' && (!isInt(r.n) || r.n < 1 || r.n > w.rows.length)) bad(`achievement ${a.id}: variety ${r.n} is not in 1..${w.rows.length}`);
		if (r.kind === 'pickaxe' && !(isInt(r.tier) && r.tier >= 1 && r.tier <= 7)) bad(`achievement ${a.id}: pickaxe tier ${r.tier} is not in 1..7`);
		if (r.kind === 'scholar' && !(r.n === 'all' || (isInt(r.n) && r.n >= 1 && r.n <= paidCards))) bad(`achievement ${a.id}: scholar n ${r.n} is not in 1..${paidCards} or 'all'`);
		if (r.kind === 'counter' && !(STATS.includes(r.stat ?? '') && isInt(r.n) && r.n >= 1)) bad(`achievement ${a.id}: counter ${r.stat} ${r.n} is not valid`);
		if (r.kind === 'counter' && isInt(r.n) && r.n > 1000000) bad(`achievement ${a.id}: counter ${r.stat} ${r.n} is above 1000000`);
	}

	// ---- quests
	const quests = d.quests;
	const qById = new Map(quests.map((q) => [q.id, q]));
	const roots = new Set(rootIds);
	const startHaveOk = new Set(d.startHaveOk);
	const qIds = new Set<string>();
	for (const q of quests) {
		if (qIds.has(q.id)) bad(`quest ${q.id}: duplicate id`);
		qIds.add(q.id);
		if (!byName.has(q.icon)) bad(`quest ${q.id}: icon ${q.icon} is not a block`);
		if (!q.label?.trim() || !q.line?.trim()) bad(`quest ${q.id}: empty label or line`);
		if (!QUEST_GROUPS_EXTRA.includes(q.group) && !d.branches.some((b) => b.id === q.group)) bad(`quest ${q.id}: unknown group ${q.group}`);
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
	for (const k of Object.keys(d.birthKit)) if (!byName.has(k)) bad(`start kit names ${k}, which is not a block`);
	if (!((d.birthKit.oak_log ?? 0) >= d.firstHourLogs)) bad(`start kit holds ${d.birthKit.oak_log ?? 0} oak logs but the first hour needs ${d.firstHourLogs}`);
	for (const q of quests.filter((x) => x.group === 'start')) for (const g of q.goal as LooseGoal[]) if (g.kind === 'have') for (const a of g.any ?? []) if (!startHaveOk.has(a)) bad(`quest ${q.id}: first-hour goal names ${a}, which a new player cannot reach`);
	// A quest must not be done at birth. Birth = the kit in the inventory, the three free roots learned, no pickaxe, empty counters.
	for (const q of quests) for (const g of q.goal as LooseGoal[]) {
		if (g.kind === 'have' && (g.any ?? []).reduce((sum, a) => sum + (d.birthKit[a] ?? 0), 0) >= (g.n ?? 0)) bad(`quest ${q.id}: already true at birth (the start kit holds ${(g.any ?? []).join('|')}; an any-of goal adds the counts)`);
		if (g.kind === 'learn' && roots.has(g.research ?? '')) bad(`quest ${q.id}: learn ${g.research}, a free root card (already learned at birth)`);
		if (g.kind === 'mined' && (g.n ?? 0) < 1) bad(`quest ${q.id}: mined n ${g.n}`);
		if (g.kind === 'pickaxe' && q.group === 'start' && (g.tier ?? 0) > d.starterMaxTier) bad(`quest ${q.id}: first-hour pickaxe tier ${g.tier} is above ${d.starterMaxTier} (needs ore a new player cannot reach)`);
	}
	for (const q of quests) if (q.card !== undefined) {
		const learnGoals = (q.goal as LooseGoal[]).filter((g) => g.kind === 'learn').map((g) => g.research);
		if (learnGoals.length !== 1 || learnGoals[0] !== q.card) bad(`quest ${q.id}: card ${q.card} does not match its learn goal ${learnGoals.join(',')}`);
	}
	if (d.openOrder.join() !== EXPECTED_OPEN.join()) bad(`OPEN_ORDER changed: got ${d.openOrder.join(',')}, expected ${EXPECTED_OPEN.join(',')} (the first one is pinned for a new player)`);
	// the board opens in OPEN_ORDER: each chain must exist, start after the first hour, and the first one must be pinnable at once
	for (const c of d.openOrder) if (!quests.some((q) => q.group === c)) bad(`OPEN_ORDER: no chain called ${c}`);
	const firstOpen = quests.find((q) => q.group === d.openOrder[0] && q.card);
	if (!firstOpen || !firstOpen.after.includes('ob_glass')) bad(`OPEN_ORDER: the first chain (${d.openOrder[0]}) does not start right after the first hour`);
	const qColor = new Map<string, number>();
	const dfsq = (id: string, p: string[]): void => {
		if (qColor.get(id) === 2) return;
		if (qColor.get(id) === 1) { bad(`quest cycle: ${[...p, id].join(' > ')}`); return; }
		qColor.set(id, 1);
		for (const a of qById.get(id)?.after ?? []) if (qById.has(a)) dfsq(a, [...p, id]);
		qColor.set(id, 2);
	};
	quests.forEach((q) => dfsq(q.id, []));
	// research known BEFORE a quest = roots + every `learn` goal on the quests it comes after (and their ancestors). Its own goal does not count.
	const qLearned = (q: EarnQuestRow): Set<string> => {
		const s = new Set(roots);
		const seen = new Set<string>();
		const walk = (x: EarnQuestRow | undefined): void => {
			if (!x || seen.has(x.id)) return;
			seen.add(x.id);
			for (const g of x.goal as LooseGoal[]) if (g.kind === 'learn') { s.add(g.research ?? ''); anc(g.research ?? '').forEach((c) => s.add(c)); }
			x.after.forEach((a) => walk(qById.get(a)));
		};
		q.after.forEach((a) => walk(qById.get(a)));
		return s;
	};
	for (const q of quests) {
		const learned = qLearned(q);
		const can = makeObtainable(new Set(learned));
		for (const g of q.goal as LooseGoal[]) {
			if (!d.goalKinds.includes(g.kind)) { bad(`quest ${q.id}: unknown goal kind ${g.kind}`); continue; }
			if (g.kind === 'have') {
				if (!isInt(g.n) || g.n < 1 || g.n > 100) bad(`quest ${q.id}: have n ${g.n} is not in 1..100`);
				for (const a of g.any ?? []) {
					if (a === TREASURE) bad(`quest ${q.id}: ${TREASURE} cannot be a goal`);
					if (!byName.has(a)) bad(`quest ${q.id}: ${a} is not a block`);
				}
				if (!(g.any ?? []).some(can)) bad(`quest ${q.id}: ${(g.any ?? []).join('|')} is not makeable with the research learned before it`);
			}
			if (g.kind === 'made') {
				if (!byName.has(g.block ?? '')) bad(`quest ${q.id}: ${g.block} is not a block`);
				else if (RAW.has(g.block!) || !recipesOf.has(g.block!)) bad(`quest ${q.id}: made ${g.block}, but it is not crafted`);
				else if (!can(g.block!)) bad(`quest ${q.id}: ${g.block} is not makeable with the research learned before it`);
			}
			if (g.kind === 'learn') {
				if (!nodeById.has(g.research ?? '')) bad(`quest ${q.id}: unknown research ${g.research}`);
				else {
					const need = [...anc(g.research!)].filter((x) => !learned.has(x));
					if (need.length) bad(`quest ${q.id}: learn ${g.research} but its parents are not learned before it: ${need.join(',')}`);
				}
			}
			if (g.kind === 'pickaxe' && !(isInt(g.tier) && g.tier >= 1 && g.tier <= 7)) bad(`quest ${q.id}: pickaxe tier ${g.tier} is not in 1..7`);
			if (g.kind === 'mined' && !(isInt(g.n) && g.n >= 1)) bad(`quest ${q.id}: mined n ${g.n} is not valid`);
			if (g.kind === 'mined' && isInt(g.n) && g.n > 1000000) bad(`quest ${q.id}: mined n ${g.n} is above 1000000`);
		}
	}

	if (problems.length) return { problems, stats: null };

	// ---- stats (the numbers of spec §3). The old file also priced every recipe; that is not a check and is not ported.
	const kinds = (n: EarnResearchRow): number => new Set(n.needs.map((x) => x.anyOf.join('|'))).size;
	const stats: EarnCheckStats = {
		freeBlocks: free.length,
		recipes: recipes.length,
		primary: recipes.filter((r) => !r.alt).length,
		alt: recipes.filter((r) => r.alt).length,
		research: nodes.length,
		paidCards,
		startRecipes: recipes.filter((r) => !r.research).length,
		freeRoots: rootIds,
		achievements: achievements.length,
		quests: quests.length,
		cardsWith3to5Kinds: nodes.filter((n) => n.needs.length && kinds(n) >= 3 && kinds(n) <= 5).length,
		cardsWithCraftedCost: nodes.filter((n) => n.needs.some((x) => x.anyOf.every((a) => !RAW.has(a) && !STUDY.has(a)))).length,
		cardsWith3to5RawKinds: nodes.filter((n) => {
			const k = new Set(n.needs.filter((x) => x.anyOf.some((a) => RAW.has(a))).map((x) => x.anyOf.join('|'))).size;
			return n.needs.length && k >= 3 && k <= 5;
		}).length,
		cardsWith3to5MinedKinds: nodes.filter((n) => {
			const k = new Set(n.needs.filter((x) => !x.anyOf.every((a) => STUDY.has(a))).map((x) => x.anyOf.join('|'))).size;
			return n.needs.length && k >= 3 && k <= 5;
		}).length,
		cardsWithBigStack: nodes.filter((n) => n.needs.some((x) => x.count >= 16)).length,
		neverGenerated,
	};
	return { problems, stats };
}
