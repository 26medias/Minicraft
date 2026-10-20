// Builds the three artifact pages from design.json + icons.json. Run: node site.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { LOGS, LEAVES, PLANKS, STRIPPED, WET, PIGMENT } from './recipes.mjs';

const SCR = '/tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad';
const D = JSON.parse(readFileSync(`${SCR}/design/design.json`, 'utf8'));
const ICONS = JSON.parse(readFileSync(`${SCR}/icons.json`, 'utf8'));
const rows = JSON.parse(readFileSync(`${SCR}/free.json`, 'utf8')).rows;
const LABEL = Object.fromEntries(rows.map((r) => [r.name, r.label]));

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function needLabel(any) {
	if (same(any, LOGS)) return { label: 'any log', icon: 'oak_log' };
	if (same(any, LEAVES)) return { label: 'any leaves', icon: 'oak_leaves' };
	if (same(any, PLANKS)) return { label: 'any planks', icon: 'oak_planks' };
	if (same(any, STRIPPED)) return { label: 'any stripped log', icon: 'stripped_oak_log' };
	if (same(any, WET)) return { label: 'ice or snow', icon: 'ice' };
	if (any.length === 2 && any[0].endsWith('_ore') && any[1] === `deepslate_${any[0]}`) return { label: any[0].replace('_ore', '') + ' ore', icon: any[0] };
	for (const [c, l] of Object.entries(PIGMENT)) if (same(any, l)) return { label: `${c} block`, icon: l[0] };
	if (any.length === 1) return { label: LABEL[any[0]] ?? any[0], icon: any[0] };
	return { label: any.map((a) => LABEL[a] ?? a).join(' / '), icon: any[0] };
}
const dec = (nd) => ({ ...needLabel(nd.any), any: nd.any, n: nd.n });

const nodeBranch = Object.fromEntries(D.nodes.map((n) => [n.id, n.branch]));
const data = {
	stats: D.stats,
	branches: D.branches,
	nodes: D.nodes.map((n) => ({ free: n.free, id: n.id, label: n.label, branch: n.branch, requires: n.requires, closure: n.closure, icon: n.icon, line: n.line, needs: n.needs.map(dec), unlocks: n.unlocks })),
	build: D.build,
	recipes: D.recipes.map((r) => ({ out: r.out, label: r.label, group: r.group, n: r.n, needs: r.needs.map(dec), rs: r.rs, br: r.rs ? nodeBranch[r.rs] : 'start', alt: r.alt, raw: r.raw, depth: r.depth, list: Object.fromEntries(Object.entries(r.rawList).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => [k, Math.round(v * 10) / 10])) })),
	raw: D.raw,
	labels: LABEL,
	achievements: D.achievements,
	agroups: D.agroups,
	quests: D.quests.map((q) => ({ ...q, goal: q.goal.map((g) => (g.kind === 'have' ? { kind: 'have', ...needLabel(g.any), any: g.any, n: g.n } : g.kind === 'made' ? { ...g, icon: g.block, label: LABEL[g.block] ?? g.block } : g)) })),
};
// only ship icons the pages can show
const used = new Set(data.raw);
data.achievements.forEach((a) => { used.add(a.icon); if (a.rule.blocks) a.rule.blocks.flat().forEach((b) => used.add(b)); });
data.quests.forEach((q) => { used.add(q.icon); q.goal.forEach((g) => { if (g.icon) used.add(g.icon); if (g.any) g.any.forEach((a) => used.add(a)); }); });
Object.values(D.agroups).forEach((g) => used.add(g.icon));
for (const r of data.recipes) { used.add(r.out); r.needs.forEach((n) => { used.add(n.icon); n.any.forEach((a) => used.add(a)); }); }
data.nodes.forEach((n) => { used.add(n.icon); n.needs.forEach((x) => { used.add(x.icon); x.any.forEach((a) => used.add(a)); }); });
data.build.forEach((n) => used.add(n.icon));
Object.values(D.branches).forEach((b) => used.add(b.icon));
const icons = Object.fromEntries([...used].filter((k) => ICONS[k]).map((k) => [k, ICONS[k]]));

let ART = {}, ART_RS = {};
try { ART_RS = JSON.parse(readFileSync(`${SCR}/art/art_rs.json`, 'utf8')); } catch { /* none yet */ }
try { ART = JSON.parse(readFileSync(`${SCR}/art/art.json`, 'utf8')); } catch { /* no art yet: pages fall back to block icons */ }

const FONTS = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;800&family=Silkscreen:wght@400;700&family=JetBrains+Mono:wght@400;700&display=swap">`;

const CSS = `
/* Layout: one calm tool page. Stone and moss tokens echo the game menu; pixel face only for headings. */
:root{--bg:#f0f3ee;--surface:#ffffff;--surface2:#e5eae2;--fg:#1a221d;--muted:#56625a;--line:#cbd4c9;--accent:#3a7a37;--accent-ink:#ffffff;--accent-soft:#dcebd8;--warn:#a85f12;--warn-soft:#f6e6d0;--bad:#a8342f;--ok:#2c7a4c;--hl:#fff3b8;
--display:'Silkscreen','Courier New',monospace;--body:'Nunito Sans',system-ui,sans-serif;--mono:'JetBrains Mono',ui-monospace,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#111714;--surface:#19211d;--surface2:#222c27;--fg:#e6ede8;--muted:#98a79d;--line:#32403a;--accent:#7fcf6f;--accent-ink:#0e170d;--accent-soft:#22331f;--warn:#e0a152;--warn-soft:#352a17;--bad:#e8827c;--ok:#74cf9a;--hl:#4a4318;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#111714;--surface:#19211d;--surface2:#222c27;--fg:#e6ede8;--muted:#98a79d;--line:#32403a;--accent:#7fcf6f;--accent-ink:#0e170d;--accent-soft:#22331f;--warn:#e0a152;--warn-soft:#352a17;--bad:#e8827c;--ok:#74cf9a;--hl:#4a4318;color-scheme:dark}
*{box-sizing:border-box}
body{background:var(--bg);color:var(--fg);font:15px/1.5 var(--body);padding-inline:16px;padding-block:20px 56px}
.wrap{max-width:1180px;margin-inline:auto}
h1,h2,h3{font-family:var(--display);font-weight:700;line-height:1.2;margin:0;text-wrap:balance;letter-spacing:.02em}
h1{font-size:clamp(22px,4.4vw,34px)}
h2{font-size:clamp(16px,2.6vw,21px);margin-block:36px 12px}
h3{font-size:14px;margin-block:0 6px}
p{margin:0 0 10px;max-width:68ch}
.lede{font-size:17px;color:var(--muted);max-width:62ch}
.tag{display:inline-block;font:700 11px var(--mono);letter-spacing:.06em;text-transform:uppercase;padding:3px 8px;border-radius:4px;background:var(--warn-soft);color:var(--warn)}
.nav{display:flex;gap:8px;flex-wrap:wrap;margin-block:14px 0}
.nav a{font:600 13px var(--body);padding:6px 12px;border:1px solid var(--line);border-radius:6px;color:var(--fg);text-decoration:none;background:var(--surface)}
.nav a[aria-current]{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.ic{width:24px;height:24px;image-rendering:pixelated;vertical-align:middle;flex:none;border-radius:2px;background:var(--surface2)}
.ic.sm{width:18px;height:18px}.ic.lg{width:36px;height:36px}
.stk{width:72px;height:72px;object-fit:contain;flex:none}.stk.lg{width:96px;height:96px}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:16px}
.grid{display:grid;gap:12px}
.g4{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.g3{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.g2{grid-template-columns:repeat(auto-fit,minmax(320px,1fr))}
.stat{padding:14px 16px}
.stat b{display:block;font:700 28px var(--mono);font-variant-numeric:tabular-nums}
.stat span{color:var(--muted);font-size:13px}
.scroll{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}
th{font:700 11px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);position:sticky;top:0;background:var(--surface)}
.num{font-family:var(--mono);font-variant-numeric:tabular-nums;text-align:right}
.chip{display:inline-flex;align-items:center;gap:5px;padding:2px 8px 2px 4px;border:1px solid var(--line);border-radius:999px;font-size:13px;background:var(--surface);white-space:nowrap}
.chip.br{border-left:4px solid var(--c,var(--line));border-radius:6px;padding-left:8px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
button,select,input{font:inherit;color:var(--fg)}
input[type=search],select{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:7px 10px}
button.btn{background:var(--accent);color:var(--accent-ink);border:0;border-radius:6px;padding:7px 14px;font-weight:700;cursor:pointer}
button.btn.ghost{background:var(--surface);color:var(--fg);border:1px solid var(--line)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.muted{color:var(--muted)}
.mono{font-family:var(--mono)}
.ok{color:var(--ok)}.bad{color:var(--bad)}
details>summary{cursor:pointer}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const HEAD = (title, _key) => `<title>${title}</title>${FONTS}<style>${CSS}</style>`;
const NAV = (cur) => `<p class="muted" style="margin:12px 0 0;font-size:13px">Part of a set of four: ${[['overview', 'Overview'], ['research', 'Research tree'], ['recipes', 'Recipes and crafting tree'], ['stickers', 'Stickers and quests']].map(([k, l]) => (k === cur ? `<b style="color:var(--fg)">${l}</b>` : l)).join(' · ')}</p>`;

const SHARED_JS = `
const DATA=${JSON.stringify(data)};
const ICONS=${JSON.stringify(icons)};
const $=(s,r=document)=>r.querySelector(s);
const el=(t,a={},...k)=>{const e=document.createElement(t);for(const[x,y]of Object.entries(a)){if(x==='class')e.className=y;else if(x==='html')e.innerHTML=y;else if(x.startsWith('on'))e.addEventListener(x.slice(2),y);else if(y!==false&&y!=null)e.setAttribute(x,y===true?'':y)}for(const c of k.flat(Infinity))if(c!=null)e.append(c.nodeType?c:document.createTextNode(c));return e};
const ico=(n,c='')=>{const s=ICONS[n];return s?el('img',{class:'ic '+c,src:s,alt:'',width:24,height:24,loading:'lazy'}):el('span',{class:'ic '+c})};
const LAB=n=>DATA.labels[n]||n.replace(/_/g,' ');
const NODE=Object.fromEntries(DATA.nodes.map(n=>[n.id,n]));
const BR=DATA.branches;
const need=(x)=>{const icons=[...new Set((x.any.length>1?x.any:[x.icon]).filter(a=>ICONS[a]))].slice(0,3);return el('span',{class:'chip',title:x.any.length>1?'any of: '+x.any.map(LAB).join(', '):LAB(x.any[0])},icons.length?icons.map(a=>ico(a,'sm')):ico(x.icon,'sm'),x.n+'× '+x.label)};
`;

// ---------------------------------------------------------------- PAGE 1: overview
function overview() {
	const S = D.stats;
	const hist = (vals, edges) => edges.map((e, i) => ({ label: i === 0 ? `≤${e}` : e === Infinity ? `>${edges[i - 1]}` : `≤${e}`, n: vals.filter((v) => v <= e && (i === 0 || v > edges[i - 1])).length }));
	const rawH = hist(D.recipes.map((r) => r.raw), [2, 6, 20, 60, Infinity]);
	const depH = Array.from({ length: 7 }, (_, d) => ({ label: String(d), n: D.recipes.filter((r) => r.depth === d).length }));
	const byBranch = Object.entries(D.branches).filter(([k]) => k !== 'build').map(([k, b]) => ({ k, ...b, nodes: D.nodes.filter((n) => n.branch === k).length, recipes: D.recipes.filter((r) => r.br === k || (r.rs && D.nodes.find((n) => n.id === r.rs)?.branch === k)).length }));
	return `${HEAD('Earn Every Block', 'overview')}
<div class="wrap">
<span class="tag">Proposal · nothing is built yet</span>
<h1 style="margin-top:10px">Earn Every Block</h1>
<p class="lede">In a "Must mine blocks to build" world, every block should come from the ground, a recipe, or a research. Today only 67 of 381 blocks do. This is the plan for the other 314, with stickers and quests to guide him through it.</p>
${NAV('overview')}

<h2>The rule, before and after</h2>
<div class="grid g2">
 <div class="panel"><h3>Today</h3><p class="muted">A block needs a count only if the world writes it, or a recipe uses it or makes it. Checked in <span class="mono">src/game/inventory.ts</span>; pinned by a passing test ("non-counted blocks are always placeable").</p>
  <div id="bar-now"></div></div>
 <div class="panel"><h3>Proposed</h3><p class="muted">Every placeable block needs a count. Water, lava, bedrock and the Treasure Block keep their own rules. Each of the 314 gets a recipe and a research that unlocks it.</p>
  <div id="bar-new"></div></div>
</div>

<h2>Three ways to get a block</h2>
<div class="grid g3">
 <div class="panel"><h3>Mine it</h3><p>56 blocks the world writes: stone, dirt, sand, logs, leaves, ores, clay, ice, snow and more. Mining adds 1 each.</p><div class="chips" id="ex-mine"></div></div>
 <div class="panel"><h3>Craft it</h3><p>${S.primary} recipes in the Craft screen. Most turn 1 to 8 mined blocks into 2 to 8 new ones, so a house stays affordable.</p><div class="chips" id="ex-craft"></div></div>
 <div class="panel"><h3>Learn it</h3><p>${S.research} research cards unlock recipe families. Each costs a few kinds of mined blocks plus one crafted "study block", such as a loom or a furnace. Three start free.</p><div class="chips" id="ex-learn"></div></div>
</div>

<h2>A first hour, as one chain</h2>
<div class="panel scroll"><div id="chain" style="display:flex;gap:10px;align-items:stretch;min-width:max-content"></div>
<p class="muted" style="margin:12px 0 0">Three cards start learned: Stone Cutting, Axe Work and Workshop Tools. So the first stone bricks come right away. The first paid card is <b>Polishing</b>: 6 granite, 6 diorite, 6 andesite and 1 crafting table. The cost asks for three kinds of stone, which sends him exploring.</p></div>

<h2>Numbers from the validated design</h2>
<div class="grid g4">
 <div class="panel stat"><b>${S.freeBlocks}</b><span>blocks that need a way to be earned</span></div>
 <div class="panel stat"><b>${S.recipes}</b><span>recipes (${S.primary} main, ${S.alt} backups for biome-only blocks)</span></div>
 <div class="panel stat"><b>${S.research}</b><span>new research cards, in 11 branches</span></div>
 <div class="panel stat"><b>${S.startPlusRoots}</b><span>recipes known from the first minute (10 plain, 17 from 3 free cards)</span></div>
 <div class="panel stat"><b>${S.achievements}</b><span>stickers (achievements), ${S.achievementsNeedNewState} need a new counter</span></div>
 <div class="panel stat"><b>${S.quests}</b><span>quests: a 9-step first hour, then one chain per branch</span></div>
 <div class="panel stat"><b>${S.maxDepth}</b><span>longest crafting chain, ore to block</span></div>
 <div class="panel stat"><b>${S.rawMedian}</b><span>mined blocks for the median block</span></div>
</div>
<div class="grid g2" style="margin-top:12px">
 <div class="panel"><h3>Mined blocks needed per block made</h3><p class="muted">Cheapest route. Most blocks cost 2 or fewer, so building stays fun. The 96-block outlier is the Netherite Block.</p><div id="h-raw"></div></div>
 <div class="panel"><h3>Crafting steps from the ground</h3><p class="muted">Depth 0 is a mined block. Depth 6 is the longest chain (Oxidized Chiseled Copper).</p><div id="h-dep"></div></div>
</div>

<h2>Branches</h2>
<div class="panel scroll"><table id="t-br"><thead><tr><th>Branch</th><th class="num">Research</th><th class="num">Recipes it unlocks</th><th>Start of the branch</th></tr></thead><tbody></tbody></table></div>

<h2>What the Craft screen could look like</h2>
<p class="muted">A sketch only. The real screen keeps the existing card style. New: a category rail, locked cards that name their research, and a Research tab that shows the tree.</p>
<div class="panel" id="mock"></div>

<h2>Rules the recipes follow</h2>
<div class="grid g2">
 <div class="panel"><h3>Cheap to build, costly to unlock</h3><p>Building blocks come in batches of 2 to 8. The effort sits in the research costs and in rare blocks (diamond, emerald, netherite).</p></div>
 <div class="panel"><h3>Never wait on a rare tree</h3><p>Logs are scarce in worldgen (about 1 to 3 per chunk on average). Wood recipes accept any log. Pigments accept several common blocks. Biome-only blocks (red sand, colored terracotta) have a backup recipe.</p></div>
 <div class="panel"><h3>Wool is the color currency</h3><p>White wool is dyed with a mined block. Two wools mix into a new color. Terracotta, glass, concrete powder and coral then take one wool of their color. A child learns color mixing along the way.</p></div>
 <div class="panel"><h3>No loops, no free copies</h3><p>No recipe needs a block that a later research makes. No chain returns to itself. Mining a placed block gives that block back, so nothing multiplies.</p></div>
</div>

<h2>Stickers and quests</h2>
<div class="grid g2">
 <div class="panel"><h3>Stickers (achievements)</h3><p>${S.achievements} stickers in 5 groups: Pickaxes, Learning (research), Collecting, Building, Digging and making. Most read data the game already saves. ${S.achievementsNeedNewState} need three small counters (blocks placed, mined, crafted). A sticker is a picture and a sparkle. It is never a currency.</p></div>
 <div class="panel"><h3>Quests</h3><p>${S.quests} quests. A 9-step first hour teaches the game by doing it, and a new world starts with a small kit (16 oak logs, 2 coal ore: enough for planks, a wood pickaxe and a stone pickaxe). Then each branch has a chain: learn a card, then make one of its signature block. A quest is a suggestion. It has no timer and cannot fail or be lost. He can pin any card, not only a quest, and the corner shows its cost.</p></div>
</div>
<p class="muted" style="margin-top:10px">Both are on the Stickers and quests page, together with the Block Book. You approved the edit to <span class="mono">CLAUDE.md</span>, which lists achievements and quests as non-goals.</p>

<h2>What the game-design skills changed</h2>
<p class="muted">I read the three skills you asked for (game-design-core, game-design-theory, gamification-loops) and checked this proposal against each lens. I used them as questions and did not copy them as rules.</p>
<div class="panel scroll"><table id="t-rev"><thead><tr><th>Lens</th><th>What I found</th><th>What changed</th></tr></thead><tbody></tbody></table></div>
<h3 style="margin-top:16px">Questions to settle by watching Noah</h3>
<p class="muted">The skills say designer intuition loses to a playtest. I could not measure the real pace, so these are for two or three sessions with him.</p>
<ul id="ptq"></ul>

<h2>What the three review rounds found</h2>
<p class="muted">Four reviewers read the spec and ran code (rigour, engine, order of work, Noah's point of view). Then the same four checked my repair and found new problems that the repair had caused. A third, narrow check found a few more. This is what they found and what I changed. I checked the important ones myself before I used them.</p>
<div class="panel scroll"><table id="t-gate"><thead><tr><th>Finding</th><th>Change</th></tr></thead><tbody></tbody></table></div>

<h2>What I checked, and what I did not</h2>
<div class="grid g2">
 <div class="panel"><h3>Checked by running code</h3>
  <ul>
   <li>All 314 uncounted blocks have exactly one main recipe. No recipe makes a block that is already free of need.</li>
   <li>Every recipe works for a player who has only its own research and the ones before it.</li>
   <li>Every research cost can be paid with the research before it. No study block comes from the research that needs it.</li>
   <li>No cycles in the research tree or the recipe graph.</li>
   <li>The checker fails on 28 seeded faults, and the unchanged design passes. They include every fault the reviewers found that the first checker missed: a recipe that makes 0 blocks, a block with no ingredients, a backup recipe that loops back to stone, a sticker for a block that worldgen never writes, a quest before its research.</li>
   <li>Rarity comes from 3 seeds × 576 generated chunks, not from guesses.</li>
   <li>Every sticker can be earned: each block it asks for is really written by worldgen (counted from generated chunks, not from a list) or craftable. Quests run in an order that never asks for a block before its research.</li>
  </ul></div>
 <div class="panel"><h3>Not checked yet (NOT TRACED)</h3>
  <ul>
   <li>Whether the multiplayer server accepts 54 new research ids in a player's extras (it stores them as opaque data, capped at 256 KiB).</li>
   <li>Whether the build bots place blocks without a count (they join as players).</li>
   <li>How the 54 cards and 314 recipes fit the Craft screen. The mock above is a sketch.</li>
   <li>Real play pace. Costs are reasoned from block counts, not from watching a child play. I tried a time simulation and threw it away: it was wrong for surface blocks.</li>
   <li>Whether the cloud save API accepts the new fields (stats, stickers, quests). Old worlds keep no record of what he held before, so they get fewer stickers at first.</li>
   <li>Mined blocks like terracotta colors depend on biome, and I sampled 24×24 chunks near the origin only.</li>
  </ul></div>
</div>

<h2>Decisions</h2>
<div class="grid g2" id="dec"></div>
</div>
<script>${SHARED_JS}
function bar(id,parts){const w=el('div',{style:'display:flex;height:34px;border-radius:6px;overflow:hidden;border:1px solid var(--line)'});for(const p of parts)w.append(el('div',{style:'flex:'+p.n+';background:'+p.c+';color:'+p.fg+';display:flex;align-items:center;justify-content:center;font:700 12px var(--mono);min-width:0;overflow:hidden',title:p.t},p.n));const leg=el('div',{class:'chips',style:'margin-top:8px'},parts.map(p=>el('span',{class:'chip',style:'padding-left:8px'},el('span',{style:'width:10px;height:10px;border-radius:2px;background:'+p.c}),p.t+': '+p.n)));$(id).append(w,leg)}
bar('#bar-now',[{n:67,c:'var(--accent)',fg:'var(--accent-ink)',t:'Need a count'},{n:314,c:'var(--surface2)',fg:'var(--muted)',t:'Free to place'}]);
bar('#bar-new',[{n:381,c:'var(--accent)',fg:'var(--accent-ink)',t:'Need a count'},{n:0,c:'var(--surface2)',fg:'var(--muted)',t:'Free to place'}].filter(p=>p.n>0));
const chips=(id,names)=>$(id).append(...names.map(n=>el('span',{class:'chip'},ico(n,'sm'),LAB(n))));
chips('#ex-mine',['stone','sand','oak_log','iron_ore','clay','snow_block','moss_block','gravel']);
chips('#ex-craft',['oak_planks','cobblestone','glass','stone_bricks','red_wool','blue_concrete','iron_block']);
chips('#ex-learn',['crafting_table','furnace','loom','smithing_table']);
const R=n=>DATA.recipes.find(r=>r.out===n&&!r.alt);
const steps=[['Mine','oak_log','a few logs'],['Craft','oak_planks','4 planks per log'],['Craft','crafting_table','4 planks'],['Mine','stone','stone, granite, diorite, andesite'],['Craft','stone_bricks','4 stone → 4 (card known)'],['Learn','polished_granite','Polishing'],['Craft','polished_granite','4 granite → 4']];
const ch=$('#chain');steps.forEach((s,i)=>{ch.append(el('div',{class:'panel',style:'padding:10px 12px;min-width:132px;text-align:center'},el('div',{class:'mono muted',style:'font-size:11px;text-transform:uppercase'},s[0]),ico(s[1],'lg'),el('div',{style:'font-weight:700;font-size:13px;margin-top:4px'},LAB(s[1])),el('div',{class:'muted',style:'font-size:12px'},s[2])));if(i<steps.length-1)ch.append(el('div',{style:'align-self:center;color:var(--muted);font-size:20px'},'→'))});
function hbar(id,rows,max){const w=el('div',{style:'display:grid;gap:6px;margin-top:6px'});for(const r of rows)w.append(el('div',{style:'display:grid;grid-template-columns:44px 1fr 44px;gap:8px;align-items:center'},el('span',{class:'mono muted'},r.label),el('div',{style:'height:16px;background:var(--surface2);border-radius:3px;overflow:hidden'},el('div',{style:'height:100%;width:'+(r.n/max*100)+'%;background:var(--accent)'})),el('span',{class:'mono num'},r.n)));$(id).append(w)}
hbar('#h-raw',${JSON.stringify(rawH)},${Math.max(...rawH.map((x) => x.n))});
hbar('#h-dep',${JSON.stringify(depH)},${Math.max(...depH.map((x) => x.n))});
const tb=$('#t-br tbody');
${JSON.stringify(byBranch)}.forEach(b=>{const first=DATA.nodes.find(n=>n.branch===b.k&&!n.requires.length)||DATA.nodes.find(n=>n.branch===b.k);tb.append(el('tr',{},el('td',{},el('span',{class:'chip br',style:'--c:'+b.color},ico(b.icon,'sm'),b.label)),el('td',{class:'num'},b.nodes),el('td',{class:'num'},b.recipes),el('td',{},first?first.label:'')))});
// mock craft screen
(function(){const m=$('#mock');const rail=['Pickaxes','Boom','Toys','Build','Wood','Stone','Colors','Metal','Nether','Research'];
const side=el('div',{style:'display:flex;flex-direction:column;gap:4px;min-width:120px'},rail.map((r,i)=>el('div',{class:'chip',style:'border-radius:6px;padding:6px 10px;'+(r==='Stone'?'background:var(--accent);color:var(--accent-ink);border-color:var(--accent)':'')},r)));
const card=(n,state)=>{const r=R(n);const locked=state==='lock';const c=el('div',{class:'panel',style:'padding:10px;display:grid;gap:6px;align-content:start;align-self:start;opacity:'+(locked?.8:1)},el('div',{style:'display:flex;gap:8px;align-items:center'},ico(n,'lg'),el('div',{},el('b',{},LAB(n)),el('div',{class:'muted',style:'font-size:12px'},locked?'Locked':'Makes '+r.n))));
if(locked)c.append(el('div',{class:'chip',style:'justify-self:start;align-self:start;height:auto;background:var(--warn-soft);color:var(--warn);border-color:transparent'},'🔒 Needs: '+NODE[r.rs].label));else{r.needs.forEach(x=>c.append(el('div',{style:'display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;font-size:12px'},el('span',{},x.label),el('span',{class:'mono'},state==='short'?Math.floor(x.n/2)+' / '+x.n:x.n+' / '+x.n))));c.append(el('div',{style:'text-align:center;border-radius:6px;padding:6px;font-weight:700;background:'+(state==='short'?'var(--surface2)':'var(--accent)')+';color:'+(state==='short'?'var(--muted)':'var(--accent-ink)')},state==='short'?'Need more':'Make'))}return c};
const g=el('div',{class:'grid g4',style:'flex:1'},card('stone_bricks','ok'),card('mossy_stone_bricks','ok'),card('smooth_stone','short'),card('polished_granite','lock'),card('cut_sandstone','lock'),card('quartz_block','lock'));
m.append(el('div',{style:'display:flex;gap:14px;flex-wrap:wrap'},side,g))})();

const REV=[
['Three loops (30 seconds, 30 minutes, 30 hours)','Mining and placing is already fun. The first proposal gave no target to a 20-minute session.','Quests give each session a target: learn a card, then make its block. Collections and the tree carry the long game.'],
['Friction test','Costs like "64 dirt" are bulk of one block. Area pickaxes break 9 to 125 blocks a swing (src/game/tools.ts), so bulk is free after the iron pickaxe. That is grind with no decision.','Research costs now ask for 3 to 5 kinds in small counts. Kinds send him to caves, biomes and ore layers.'],
['Endowed progress','A child who starts at 0% tends to quit. One who starts at 20% keeps going.','Three cards start learned. 27 recipes are known in the first minute. The first paid card is Polishing.'],
['Kinds of fun','This game is Expression, Discovery and Sensation. It is not Challenge.','Locked cards show a dark silhouette. Stickers reward collecting and building. No scores, no rankings.'],
['Complexity is not depth','54 cards, 322 recipes, study blocks, stickers and quests is a lot for a 7-year-old. By the simplification test, study blocks go first.','Icon-first screens, quests as the tutorial, a Make max button. Branches can merge. Study blocks are your call.'],
['Ethical engagement','The skills warn about streaks, fear of missing out, leaderboards and random rewards.','None are used. Completion is latched. No timers. Rewards are cosmetic. The parent menu already limits play time.'],
['Progress curve','Code alone cannot tell me the real pace. My simulation was wrong and I dropped it.','One number scales every research cost, so you can tune after watching him. Target, not yet checked: each of the first three paid cards takes about 10 minutes.'],
['Designing for yourself','A tree that pleases an adult can confuse a child.','Playtest questions below.'],
];
$('#t-rev tbody').append(...REV.map(r=>el('tr',{},el('td',{},el('b',{},r[0])),el('td',{},r[1]),el('td',{},r[2]))));
$('#ptq').append(...['Does he open the Research screen by himself, and how soon?','Which quest does he pin first? Does he finish it or switch?','Does he read the card text, or only look at the pictures?','Where does he stop and ask for help?','Does he ask for more than 8 of a block at once?','Which stickers does he chase? Which does he ignore?','Does he build more or less than before the earn rule?'].map(x=>el('li',{style:'margin-bottom:4px'},x)));
const GATE=[
['Two stickers could never be earned. Worldgen never writes plain diamond ore or plain redstone ore. My checker trusted a list and passed them.','Stickers take either ore variant. The checker now counts a block as mined only if generated chunks contain it.'],
['The checker missed 13 of 19 new faults.','It is hardened and has a mutation runner: 28 seeded faults, all caught.'],
['The EARN_ALL flag did not protect the live rule. One new recipe row changed it, and 24 tests went red.','The 322 recipes live in their own list until the flip. The flag is the only switch.'],
['A stale browser tab could grant the old-world gift twice.','The gift sets "at least 16", not "add 16". New worlds are born marked. An API-only release goes first.'],
['"Make 8 gold blocks" lost its progress when he built, and cost 48 gold ore. 37 of 54 cards had no quest, and 8 quests showed at once.','"Make one" is latched. Gather quests are gone. He can pin any card, and one next quest is pinned for him.'],
['The whole tree is too much for a 7-year-old on one screen.','A one-branch view shows 4 to 14 cards, big. Open the Research tree page and pick a branch.'],
['Red and amethyst were needed too early, and 10 names were hard to read.','Granite counts as red. Ice and Tint no longer needs amethyst. Ten names and four lines are simpler.'],
['The emerald sticker looked like a smiling slime. The obsidian card looked like a butterfly.','Both and the sculk card are redrawn.'],
['The Craft tab strip has 17 tabs, not 15, and does not fit at 1024 px.','Tabs wrap. The card grid is shorter.'],
['A full hotbar would let a craft overwrite the block in his hand.','A crafted block stays in the inventory when no slot is free.'],
['The rule would also count siege variant rows.','The rule covers core ids below 1100 only: 380 blocks, 66 counted today.'],
['Old worlds on worldgen 1 and 2 have no logs and no coal.','The rule applies only from worldgen 3. Julien: do any such must-mine worlds exist?'],
['SECOND REVIEW. The 54 new research cards would show in every world, even with the flag off.','New cards live in their own list until the flip. Their ids join the core ids at once, so the siege hints stay right.'],
['SECOND REVIEW. The gift "at least 16" could give back blocks he had already spent.','The gift gives 16 only of blocks that have no entry yet. A spent block keeps its entry at 0 and is never refilled.'],
['SECOND REVIEW. The gift ignored the worldgen rule, and the rule had no way to know the world.','One test, "is this an earn world", is used for the rule, the gift, the kit, the tabs and the counters. It widens the existing mustMine flag.'],
['SECOND REVIEW. The checker still missed 6 of 18 new faults.','11 more seeded faults. All 50 are caught. Pins (free root cards, never-written ores, the board order) fail on any drift.'],
['SECOND REVIEW. The rollback order was backwards, and R1 had the rule but no tutorial.','Rollback lowers the minimum version first. The first-hour quests and the tracker move into R1.'],
['SECOND REVIEW. The start kit (8 logs) covered only half of what the first hour needs.','16 logs and 2 coal ore.'],
['SECOND REVIEW. "Red block" hid that common granite counts. Four names promised things that do not work.','Chips show the accepted blocks, granite first. Yellow accepts sand. Lodestone, Gadget Blocks, Odd Sand, The End.'],
['SECOND REVIEW. A make quest would complete by mining or by a block a friend placed, and minute 12 had no pinned quest.','A list of crafted blocks is saved. The Stone chain is pinned first, 3 quests show, long goals wait.'],
['SECOND REVIEW. Craft tabs were dropped when the pack list refreshed, and a full hotbar fix would break the treasure block.','Extra tabs are added after the pack tabs. The slot fix changes only earn worlds.'],
['SECOND REVIEW. The layout test cannot run in the unit test setup (no browser).','It is a headless browser smoke script, plus a plain test of the tab count and width.'],

['THIRD CHECK. Nine of the 25 first-release quests waited behind a second-release quest, so the board would stop after the first Stone quest.','Chains start after the learn quest of the card they need. The checker enforces the release order.'],
['THIRD CHECK. A stale browser also drops the saved quest list, not only the gift marker. The research lookup did not know the new cards.','The spec says what is lost and why it is harmless. The lookup searches the new list, and a test pins it.'],
['THIRD CHECK. The second family member joins a multiplayer world as "near", so he would get no start kit.','A new multiplayer player is found by his empty extras. Solo uses "no save and not multiplayer".'],
['THIRD CHECK. The checker missed 10 of 14 new faults again, mostly in my newest checks.','11 more seeded faults. All 50 are caught.'],
];
$('#t-gate tbody').append(...GATE.map(r=>el('tr',{},el('td',{},r[0]),el('td',{},r[1]))));
// decisions
const DEC=[
['Old must-mine worlds','Yes. The new rule applies, with a one-time gift of 16 of each block the world has already placed, so nothing he built becomes unplaceable. New worlds get no gift.','Decided by you.'],
['Quest rewards','No block gifts, except one small bundle in the first-hour quests. A finished quest shows a check and opens the next one. A sticker comes at the end of a chain.','Decided by you ("Sure").'],
['Block Book','A page of all 381 blocks as dark silhouettes. A block fills in the first time he holds it. No points. Needs no new saved data: it reads the inventory keys the game already saves.','Decided by you: yes.'],
['CLAUDE.md','The non-goal lines about research, achievements and quests are replaced with the new rules and the guardrails on the Stickers page.','Decided by you: yes. Done in the spec commit.'],
['Study blocks','Kept for now. A study block is a block you hand in to learn a card, for example a loom to learn Weaving. It makes the workshop blocks matter.','You had no preference, so I chose. Each card needs one line to drop it. We can cut them after watching Noah.'],
['Defaults, unless you object','Locked cards show a dark silhouette. One pinned quest or card in a corner, picked by him. A Make 1 / Make max choice on each card. 3 cards start free (27 recipes known at the start). A new world starts with 16 oak logs and 2 coal ore (the first-hour bundle). The rule applies only to worlds made with worldgen 3 or newer.','Say so if any of these feels wrong.'],
];
$('#dec').append(...DEC.map(d=>el('div',{class:'panel'},el('h3',{},d[0]),el('p',{},d[1]),el('p',{class:'muted'},d[2]))));
</script>`;
}

// ---------------------------------------------------------------- PAGE 2: research tree
function research() {
	return `${HEAD('Research Tree', 'research')}
<div class="wrap">
<span class="tag">Proposal · nothing is built yet</span>
<h1 style="margin-top:10px">Research Tree</h1>
<p class="lede">${D.nodes.length} new research cards in 11 branches. Pick a branch to see its cards big, as a child would. Pick "All branches" for the whole map. A line means "learn this first".</p>
${NAV('research')}
<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-block:16px 10px">
 <label for="f-br" class="muted">Branch</label><select id="f-br"><option value="">All branches (map)</option></select>
 <button class="btn ghost" id="b-clear">Clear selection</button>
 <span class="muted" id="count"></span>
</div>
<div class="chips" id="legend" style="margin-bottom:10px"></div>
<div class="panel scroll" id="host" style="padding:0"><svg id="svg" role="img" aria-label="Research tree"></svg></div>
<div class="panel" id="detail" style="margin-top:12px"><p class="muted" style="margin:0">Click a research card.</p></div>
<h2>How a research works</h2>
<div class="grid g3">
 <div class="panel"><h3>Cost</h3><p>A few kinds of mined blocks plus one study block. The study block always comes from an earlier research, so you cannot get stuck.</p></div>
 <div class="panel"><h3>Unlock</h3><p>A research opens a family of recipes in the Craft screen. It gives no block itself. He can pin any card to follow its cost in a corner of the screen.</p></div>
 <div class="panel"><h3>Order</h3><p>Lines show the order. A parent in another branch is named on the card as "also needs". The 4 Wide Placing cards already exist in the game and stay as they are.</p></div>
</div>
</div>
<script>${SHARED_JS}
const RS=${JSON.stringify(ART_RS)};
const ALL=[...DATA.nodes,...DATA.build.map(b=>({...b,closure:[],needs:[],unlocks:[],isBuild:true}))];
const byId=Object.fromEntries(ALL.map(n=>[n.id,n]));
const gdepth={};const gdp=id=>gdepth[id]??(gdepth[id]=byId[id].requires.length?1+Math.max(...byId[id].requires.map(gdp)):0);ALL.forEach(n=>gdp(n.id));
const ORDER=['work','wood','stone','color','ice','metal','nether','end','light','garden','ocean','build'];
const NS='http://www.w3.org/2000/svg';const s=(t,a={},...k)=>{const e=document.createElementNS(NS,t);for(const[x,v]of Object.entries(a))e.setAttribute(x,v);k.forEach(c=>e.append(c));return e};
const svg=$('#svg');
let sel=null,view='',nodeEls={},edges=[],pos={},shown=[];
function build(){
 svg.replaceChildren();nodeEls={};edges=[];pos={};
 const big=!!view;const NW=big?270:214,NH=big?88:66,CW=big?330:254,IMG=big?70:54,FS=big?15:13,PADX=14,PADY=16,LANE_PAD=14;
 shown=view?ALL.filter(n=>n.branch===view):ALL;
 const ids=new Set(shown.map(n=>n.id));
 const depth={};const dp=id=>depth[id]??(depth[id]=(byId[id].requires.filter(r=>ids.has(r)).length?1+Math.max(...byId[id].requires.filter(r=>ids.has(r)).map(dp)):0));shown.forEach(n=>dp(n.id));
 const lanes=(view?[view]:ORDER).map(k=>({k,nodes:shown.filter(n=>n.branch===k)}));
 let y=PADY;
 for(const l of lanes){const per={};for(const n of l.nodes){per[depth[n.id]]=(per[depth[n.id]]??0);n._row=per[depth[n.id]]++}const rows=Math.max(1,...Object.values(per));l.y=y;l.h=rows*(NH+10)-10+LANE_PAD*2;for(const n of l.nodes)pos[n.id]={x:PADX+depth[n.id]*CW,y:y+LANE_PAD+n._row*(NH+10)};y+=l.h+10}
 const maxD=Math.max(...Object.values(depth));const W=PADX*2+(maxD+1)*CW-(CW-NW),H=y;
 svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('width',W);svg.setAttribute('height',H);svg.style.display='block';
 const gE=s('g'),gN=s('g');
 for(const l of lanes){const b=BR[l.k];svg.append(s('rect',{x:4,y:l.y,width:W-8,height:l.h,rx:8,fill:'var(--surface2)',opacity:.45}),s('rect',{x:4,y:l.y,width:5,height:l.h,rx:2,fill:b.color}))}
 svg.append(gE,gN);
 for(const n of shown)for(const r of n.requires){if(!pos[r])continue;const a=pos[r],b=pos[n.id];const x1=a.x+NW,y1=a.y+NH/2,x2=b.x,y2=b.y+NH/2;const dx=Math.max(34,(x2-x1)/2);const p=s('path',{d:'M'+x1+','+y1+' C'+(x1+dx)+','+y1+' '+(x2-dx)+','+y2+' '+x2+','+y2,fill:'none',stroke:'var(--muted)','stroke-width':big?2.4:1.6,opacity:.5});gE.append(p);edges.push({from:r,to:n.id,p})}
 for(const n of shown){const p=pos[n.id],b=BR[n.branch];const g=s('g',{transform:'translate('+p.x+','+p.y+')',style:'cursor:pointer',tabindex:0,role:'button','aria-label':n.label});
  g.append(s('rect',{width:NW,height:NH,rx:8,fill:'var(--surface)',stroke:b.color,'stroke-width':2}));
  g.append(s('rect',{width:6,height:NH,rx:3,fill:b.color}));
  g.append(RS[n.id]?s('image',{href:RS[n.id],x:10,y:(NH-IMG)/2,width:IMG,height:IMG}):s('image',{href:ICONS[n.icon]||'',x:14,y:(NH-28)/2,width:28,height:28,style:'image-rendering:pixelated'}));
  const lim=big?17:15;const words=n.label.split(' ');let l1=n.label,l2='';if(n.label.length>lim){let a='';for(const w of words){if((a+' '+w).trim().length>lim&&a){break}a=(a+' '+w).trim()}l1=a;l2=n.label.slice(a.length).trim()}
  const tx=IMG+22;
  const t=s('text',{x:tx,y:l2?(big?30:24):NH/2+(big?-2:2),fill:'var(--fg)','font-size':FS,'font-weight':700,'font-family':'Nunito Sans, sans-serif'});t.textContent=l1;g.append(t);
  if(l2){const t2=s('text',{x:tx,y:big?50:40,fill:'var(--fg)','font-size':FS,'font-weight':700,'font-family':'Nunito Sans, sans-serif'});t2.textContent=l2;g.append(t2)}
  const c=s('text',{x:NW-8,y:big?18:NH-7,fill:'var(--muted)','font-size':10,'text-anchor':'end','font-family':'JetBrains Mono, monospace'});c.textContent=n.isBuild?'exists':((n.free?'FREE · ':'')+n.unlocks.length+(n.unlocks.length===1?' recipe':' recipes'));g.append(c);
  if(big){const out=n.requires.filter(r=>!ids.has(r)).map(r=>byId[r].label);if(out.length){const o=s('text',{x:tx,y:NH-7,fill:'var(--warn)','font-size':11,'font-family':'Nunito Sans, sans-serif'});o.textContent='also needs: '+out.join(', ').slice(0,26);g.append(o)}}
  g.addEventListener('click',()=>select(n.id));g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(n.id)}});
  gN.append(g);nodeEls[n.id]=g}
}
function related(id){const up=new Set(),down=new Set();const u=x=>byId[x].requires.forEach(r=>{if(!up.has(r)){up.add(r);u(r)}});u(id);const kids={};ALL.forEach(n=>n.requires.forEach(r=>(kids[r]??=[]).push(n.id)));const d=x=>(kids[x]||[]).forEach(k=>{if(!down.has(k)){down.add(k);d(k)}});d(id);return{up,down}}
function paint(){const rel=sel?related(sel):null;
 for(const n of shown){const g=nodeEls[n.id];let o=1;if(rel&&!(n.id===sel||rel.up.has(n.id)||rel.down.has(n.id)))o=.18;g.setAttribute('opacity',o);g.firstChild.setAttribute('stroke-width',n.id===sel?4:2)}
 for(const e of edges){let o=.5,w=svg.getAttribute('height')>0&&view?2.4:1.6,c='var(--muted)';if(rel){const on=(e.to===sel&&rel.up.has(e.from))||(e.from===sel&&rel.down.has(e.to))||(rel.up.has(e.from)&&(rel.up.has(e.to)||e.to===sel))||(rel.down.has(e.to)&&(rel.down.has(e.from)||e.from===sel));if(on){o=1;w=3;c='var(--accent)'}else o=.08}e.p.setAttribute('opacity',o);e.p.setAttribute('stroke-width',w);e.p.setAttribute('stroke',c)}
 $('#count').textContent=shown.length+' cards shown'+(view?' ('+BR[view].label+')':' of '+ALL.length)}
function select(id){sel=id;paint();show(id)}
function show(id){const n=byId[id],b=BR[n.branch],d=$('#detail');d.replaceChildren();
 d.append(el('div',{style:'display:flex;gap:12px;align-items:center;flex-wrap:wrap'},RS[n.id]?el('img',{class:'stk lg',src:RS[n.id],alt:''}):ico(n.icon,'lg'),el('div',{},el('h3',{style:'margin:0'},n.label),el('div',{class:'muted'},n.line)),el('span',{class:'chip br',style:'--c:'+b.color},b.label),el('span',{class:'chip'},'Step '+(gdepth[id]+1))));
 if(n.isBuild){d.append(el('p',{class:'muted',style:'margin-top:10px'},'Already in the game. Costs and rules are in docs/crafting.md.'));return}
 d.append(el('h3',{style:'margin-top:14px'},'Cost'),n.free?el('span',{class:'tag',style:'background:var(--accent-soft);color:var(--accent)'},'Free. Known from the first minute.'):el('div',{class:'chips'},n.needs.map(need)));
 d.append(el('h3',{style:'margin-top:14px'},'Learn first'),n.requires.length?el('div',{class:'chips'},n.requires.map(r=>el('button',{class:'chip',style:'cursor:pointer',onclick:()=>{if(view&&byId[r].branch!==view)setView('');select(r)}},RS[r]?el('img',{src:RS[r],alt:'',style:'width:22px;height:22px;object-fit:contain'}):ico(byId[r].icon,'sm'),byId[r].label))):el('span',{class:'muted'},'Nothing. Available from the start.'));
 d.append(el('h3',{style:'margin-top:14px'},'Unlocks '+n.unlocks.length+(n.unlocks.length===1?' recipe':' recipes')),el('div',{class:'chips'},n.unlocks.map(u=>el('span',{class:'chip',title:LAB(u)},ico(u,'sm'),LAB(u)))))}
const sb=$('#f-br');ORDER.filter(k=>k!=='build').forEach(k=>sb.append(el('option',{value:k},BR[k].label)));
function setView(v){view=v;sb.value=v;sel=null;build();paint();$('#detail').replaceChildren(el('p',{class:'muted',style:'margin:0'},'Click a research card.'))}
sb.addEventListener('change',()=>setView(sb.value));
$('#b-clear').addEventListener('click',()=>{sel=null;paint();$('#detail').replaceChildren(el('p',{class:'muted',style:'margin:0'},'Click a research card.'))});
$('#legend').append(...ORDER.filter(k=>k!=='build').map(k=>el('button',{class:'chip br',style:'--c:'+BR[k].color+';cursor:pointer',onclick:()=>setView(k)},ico(BR[k].icon,'sm'),BR[k].label)));
build();paint();
</script>`;
}

// ---------------------------------------------------------------- PAGE 3: recipes + crafting tree
function recipes() {
	return `${HEAD('Recipe Book', 'recipes')}
<div class="wrap">
<span class="tag">Proposal · nothing is built yet</span>
<h1 style="margin-top:10px">Recipe Book and Crafting Tree</h1>
<p class="lede">${D.recipes.length} recipes for the ${D.stats.freeBlocks} blocks that have none today. Search the book, open any block to see its whole chain, or view a branch as a map.</p>
${NAV('recipes')}
<div class="nav" role="tablist" style="margin-top:18px">
 <a href="#" role="tab" data-tab="book" aria-current="page">Recipe book</a>
 <a href="#" role="tab" data-tab="tree">Chain of one block</a>
 <a href="#" role="tab" data-tab="flow">Branch map</a>
</div>

<section id="p-book" style="margin-top:14px">
 <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
  <label for="q" class="muted">Search</label><input type="search" id="q" placeholder="block or ingredient" style="min-width:200px">
  <label for="fb" class="muted">Branch</label><select id="fb"><option value="">All</option></select>
  <label class="muted"><input type="checkbox" id="alt" checked> show backup recipes</label>
  <span class="muted" id="cnt"></span>
 </div>
 <div class="panel scroll" style="padding:0;max-height:70vh"><table><thead><tr><th>Block</th><th class="num">Makes</th><th>Ingredients</th><th>Research</th><th class="num" title="Mined blocks for one block, cheapest route">Mined cost</th></tr></thead><tbody id="tb"></tbody></table></div>
</section>

<section id="p-tree" hidden style="margin-top:14px">
 <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
  <label for="pick" class="muted">Block</label><input type="search" id="pick" list="dl" placeholder="type a block, e.g. Oxidized Chiseled Copper" style="min-width:280px"><datalist id="dl"></datalist>
  <span class="muted">Try:</span><span class="chips" id="tryit"></span>
 </div>
 <div class="grid g2"><div class="panel" id="tr-tree"></div><div class="panel" id="tr-sum"></div></div>
</section>

<section id="p-flow" hidden style="margin-top:14px">
 <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
  <label for="fl" class="muted">Branch</label><select id="fl"></select>
  <span class="muted">Left is mined. Each column is one more crafting step. Hover a block to light its chain.</span>
 </div>
 <div class="panel scroll" style="padding:0"><svg id="fsvg" role="img" aria-label="Crafting map"></svg></div>
</section>
</div>
<script>${SHARED_JS}
const RECS=DATA.recipes;const MAIN={};RECS.forEach(r=>{if(!r.alt)MAIN[r.out]=r});const ALT={};RECS.forEach(r=>{if(r.alt)ALT[r.out]=r});
const RAW=new Set(DATA.raw);
const brName=r=>r.br==='start'?'Start':(BR[r.br]?BR[r.br].label:r.br);
// tabs
document.querySelectorAll('[data-tab]').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();document.querySelectorAll('[data-tab]').forEach(x=>x.removeAttribute('aria-current'));a.setAttribute('aria-current','page');['book','tree','flow'].forEach(k=>{$('#p-'+k).hidden=k!==a.dataset.tab});if(a.dataset.tab==='flow')drawFlow()}));
// book
const fb=$('#fb');fb.append(el('option',{value:'start'},'Start (no research)'));Object.entries(BR).filter(([k])=>k!=='build').forEach(([k,b])=>fb.append(el('option',{value:k},b.label)));
function book(){const q=$('#q').value.trim().toLowerCase(),f=fb.value,alt=$('#alt').checked;const tb=$('#tb');tb.replaceChildren();let n=0;
for(const r of RECS){if(r.alt&&!alt)continue;if(f&&r.br!==f)continue;if(q&&!(r.label.toLowerCase().includes(q)||r.out.includes(q.replace(/ /g,'_'))||r.needs.some(x=>x.label.toLowerCase().includes(q))))continue;n++;
tb.append(el('tr',{},el('td',{},el('span',{class:'chip',style:'border:0;background:none'},ico(r.out),el('b',{},r.label),r.alt?el('span',{class:'tag',style:'margin-left:4px'},'backup'):null)),el('td',{class:'num'},r.n),el('td',{},el('div',{class:'chips'},r.needs.map(need))),el('td',{},r.rs?el('span',{class:'chip br',style:'--c:'+BR[r.br].color},NODE[r.rs].label):el('span',{class:'muted'},'start')),el('td',{class:'num'},r.alt?'':r.raw)))}
$('#cnt').textContent=n+' recipes'}
['input','change'].forEach(e=>{$('#q').addEventListener(e,book);fb.addEventListener(e,book);$('#alt').addEventListener(e,book)});book();
// tree of one block
const dl=$('#dl');const NAMES=Object.keys(MAIN).sort((a,b)=>LAB(a).localeCompare(LAB(b)));NAMES.forEach(n=>dl.append(el('option',{value:LAB(n)})));
const byLabel=Object.fromEntries(NAMES.map(n=>[LAB(n).toLowerCase(),n]));
function cheapest(x){let best=null;for(const a of x.any){const c=RAW.has(a)?1:(MAIN[a]?MAIN[a].raw:999);if(!best||c<best.c)best={a,c}}return best.a}
function node(name,qty,d){const raw=RAW.has(name)||!MAIN[name];const r=MAIN[name];const row=el('span',{class:'chip',style:'border:0;background:none'},ico(name,'sm'),el('b',{},LAB(name)),el('span',{class:'mono muted'},'× '+qty));
if(raw||d>7)return el('div',{style:'padding:3px 0 3px 4px'},row,el('span',{class:'tag',style:'background:var(--accent-soft);color:var(--accent);margin-left:6px'},'mined'));
const crafts=Math.ceil(qty/r.n);const det=el('details',{open:d<3},el('summary',{},row,el('span',{class:'muted',style:'font-size:12px;margin-left:6px'},crafts+' craft'+(crafts>1?'s':'')+' of '+r.n+(r.rs?' · '+NODE[r.rs].label:' · start'))));
const kids=el('div',{style:'margin-left:14px;border-left:2px solid var(--line);padding-left:10px'});for(const x of r.needs){const a=cheapest(x);kids.append(node(a,x.n*crafts,d+1))}det.append(kids);return det}
function drawTree(name){const t=$('#tr-tree'),s=$('#tr-sum');t.replaceChildren();s.replaceChildren();const r=MAIN[name];if(!r){t.append(el('p',{class:'muted'},'Pick a block from the list.'));return}
t.append(el('h3',{},'How to make 1 '+LAB(name)),node(name,1,0));
const need=new Set();(function walk(n){const rr=MAIN[n];if(!rr||RAW.has(n))return;if(rr.rs)need.add(rr.rs);rr.needs.forEach(x=>walk(cheapest(x)))})(name);
const all=new Set();need.forEach(id=>{all.add(id);NODE[id].closure.forEach(c=>all.add(c))});
const order=[...all].sort((a,b)=>NODE[a].closure.length-NODE[b].closure.length);
s.append(el('h3',{},'Mined blocks for 1'),el('div',{class:'chips'},Object.entries(r.list).map(([k,v])=>el('span',{class:'chip'},ico(k,'sm'),(v<1?'~'+v:v)+'× '+LAB(k)))),el('p',{class:'muted',style:'margin-top:6px'},'About '+r.raw+' mined blocks in all, by the cheapest route.'));
s.append(el('h3',{style:'margin-top:14px'},'Research to learn, in order'),order.length?el('ol',{style:'margin:0;padding-left:20px'},order.map(id=>el('li',{style:'margin-bottom:4px'},el('b',{},NODE[id].label),' ',el('span',{class:'muted'},'('+BR[NODE[id].branch].label+')')))):el('p',{class:'muted'},'None. This one is known from the start.'),el('p',{class:'muted',style:'margin-top:8px'},'Crafting steps: '+r.depth+'.'))}
$('#pick').addEventListener('input',e=>{const n=byLabel[e.target.value.trim().toLowerCase()];if(n)drawTree(n)});
['oxidized_chiseled_copper','red_nether_bricks','magenta_glazed_terracotta','netherite_block','sea_lantern','jack_o_lantern'].forEach(n=>$('#tryit').append(el('button',{class:'chip',style:'cursor:pointer',onclick:()=>{$('#pick').value=LAB(n);drawTree(n)}},ico(n,'sm'),LAB(n))));
drawTree('oxidized_chiseled_copper');$('#pick').value=LAB('oxidized_chiseled_copper');
// flow map
const fl=$('#fl');Object.entries(BR).filter(([k])=>k!=='build').forEach(([k,b])=>fl.append(el('option',{value:k},b.label)));fl.value='stone';fl.addEventListener('change',drawFlow);
const NS='http://www.w3.org/2000/svg';const sv=(t,a={},...k)=>{const e=document.createElementNS(NS,t);for(const[x,v]of Object.entries(a))e.setAttribute(x,v);k.forEach(c=>e.append(c));return e};
function drawFlow(){const br=fl.value;const svg=$('#fsvg');svg.replaceChildren();const inB=new Set(RECS.filter(r=>!r.alt&&r.br===br).map(r=>r.out));
const nodes=new Set(inB);inB.forEach(o=>MAIN[o].needs.forEach(x=>{const a=cheapest(x);if(MAIN[a]&&!RAW.has(a))nodes.add(a)}));
const hasRawIn=new Set();const lvl={};const L=n=>{if(lvl[n]!=null)return lvl[n];const r=MAIN[n];let m=0;r.needs.forEach(x=>{const a=cheapest(x);if(nodes.has(a))m=Math.max(m,L(a))});return lvl[n]=m+1};
[...nodes].forEach(L);
// raw ingredients as level 0 nodes (only those used by in-branch recipes)
const raws=new Set();inB.forEach(o=>MAIN[o].needs.forEach(x=>{const a=cheapest(x);if(!nodes.has(a))raws.add(a)}));
const cols={};[...nodes].forEach(n=>(cols[lvl[n]]??=[]).push(n));cols[0]=[...raws];
const NW=150,NH=30,CW=190,RH=36,PX=12,PY=14;const maxL=Math.max(...Object.keys(cols).map(Number));
const colKeys=Object.keys(cols).map(Number).sort((a,b)=>a-b);const pos={};let H=0;
colKeys.forEach(c=>{cols[c].sort((a,b)=>LAB(a).localeCompare(LAB(b)));cols[c].forEach((n,i)=>{pos[n]={x:PX+c*CW,y:PY+i*RH};H=Math.max(H,PY+(i+1)*RH)})});
const W=PX*2+(maxL+1)*CW-(CW-NW);svg.setAttribute('viewBox','0 0 '+W+' '+(H+PY));svg.setAttribute('width',W);svg.setAttribute('height',H+PY);svg.style.display='block';
const gE=sv('g'),gN=sv('g');svg.append(gE,gN);const edges=[];
[...nodes].forEach(o=>MAIN[o].needs.forEach(x=>{const a=cheapest(x);if(!pos[a])return;const p=pos[a],q=pos[o];const x1=p.x+NW,y1=p.y+NH/2,x2=q.x,y2=q.y+NH/2;const dx=Math.max(30,(x2-x1)/2);const path=sv('path',{d:'M'+x1+','+y1+' C'+(x1+dx)+','+y1+' '+(x2-dx)+','+y2+' '+x2+','+y2,fill:'none',stroke:'var(--muted)','stroke-width':1.3,opacity:.35});gE.append(path);edges.push({a,o,path})}));
const col=BR[br].color;const els={};
Object.keys(pos).forEach(n=>{const p=pos[n];const g=sv('g',{transform:'translate('+p.x+','+p.y+')'});const isRaw=!nodes.has(n);const out=inB.has(n);
g.append(sv('rect',{width:NW,height:NH,rx:6,fill:'var(--surface)',stroke:isRaw?'var(--accent)':(out?col:'var(--line)'),'stroke-width':isRaw?1.5:2,'stroke-dasharray':isRaw?'4 3':'none'}));
g.append(sv('image',{href:ICONS[n]||'',x:6,y:6,width:18,height:18,style:'image-rendering:pixelated'}));
const t=sv('text',{x:30,y:20,fill:'var(--fg)','font-size':12,'font-family':'Nunito Sans, sans-serif','font-weight':out?700:400});t.textContent=LAB(n).length>20?LAB(n).slice(0,19)+'…':LAB(n);g.append(t);
g.addEventListener('mouseenter',()=>hi(n));g.addEventListener('mouseleave',()=>hi(null));gN.append(g);els[n]=g});
function hi(n){if(!n){Object.values(els).forEach(g=>g.setAttribute('opacity',1));edges.forEach(e=>{e.path.setAttribute('opacity',.35);e.path.setAttribute('stroke','var(--muted)');e.path.setAttribute('stroke-width',1.3)});return}
const up=new Set([n]);(function u(x){edges.forEach(e=>{if(e.o===x&&!up.has(e.a)){up.add(e.a);u(e.a)}})})(n);const dn=new Set([n]);(function d(x){edges.forEach(e=>{if(e.a===x&&!dn.has(e.o)){dn.add(e.o);d(e.o)}})})(n);
Object.entries(els).forEach(([k,g])=>g.setAttribute('opacity',(up.has(k)||dn.has(k))?1:.15));
edges.forEach(e=>{const on=(up.has(e.a)&&up.has(e.o))||(dn.has(e.a)&&dn.has(e.o));e.path.setAttribute('opacity',on?1:.05);e.path.setAttribute('stroke',on?'var(--accent)':'var(--muted)');e.path.setAttribute('stroke-width',on?2.4:1.3)})}}
book();
</script>`;
}


// ---------------------------------------------------------------- PAGE 4: stickers and quests
function stickers() {
	const S = D.stats;
	return `${HEAD('Stickers and Quests', 'stickers')}
<div class="wrap">
<span class="tag">Proposal · nothing is built yet</span>
<h1 style="margin-top:10px">Stickers and Quests</h1>
<p class="lede">${S.achievements} stickers to collect and ${S.quests} quests to follow. They guide a new player through ${S.research} research cards and ${S.recipes} recipes. Everything here is quiet and optional.</p>
${NAV('stickers')}

<h2>The guardrails</h2>
<div class="grid g2">
 <div class="panel"><h3>Never</h3><ul style="margin:0;padding-left:20px"><li>Streaks, daily rewards or "come back tomorrow"</li><li>Timers, expiry or failing a quest</li><li>Losing a sticker or a finished quest</li><li>Leaderboards or comparing players</li><li>Random loot or surprise rewards</li><li>A points currency, or any prize that buys blocks</li></ul></div>
 <div class="panel"><h3>Always</h3><ul style="margin:0;padding-left:20px"><li>Latched: once done, it stays done, even if he spends the blocks</li><li>Shown as "11 / 16", so he always sees how close he is</li><li>One small toast at a time, queued, with a sparkle and a chime</li><li>Stopping is fine. Nothing waits for him</li><li>Old worlds get the stickers their saved data proves</li></ul></div>
</div>

<h2>Stickers</h2>
<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px"><label for="ag" class="muted">Group</label><select id="ag"><option value="">All groups</option></select><span class="muted" id="acnt"></span></div>
<div class="grid g3" id="stk"></div>

<h2>What the sticker page could look like</h2>
<p class="muted">A sketch. Stickers he has not earned are dark silhouettes. Collections show how many he holds.</p>
<div class="panel" id="stk-mock"></div>

<h2>The Block Book</h2>
<p class="muted">A page of all 381 blocks. Blocks he has not held yet are dark silhouettes with a question mark. The first time he holds one, it fills in with a small pop. The page shows \"87 / 376\" and groups by family. Four blocks that no world makes are hidden, so 100% is reachable. It needs no new saved data.</p>
<div class="panel" id="book-mock"></div>

<h2>Quests</h2>
<p class="muted">The first hour is nine small steps, and the Stone chain is pinned for him next. After that the board opens one chain at a time (Stone, Wood, Workshop, Garden, Ice, Metal) and shows 3. The long goals wait until 8 other quests are done. Each chain: learn a card, then make one of its signature block. A make quest counts only a block he crafted, not one he mined or a friend placed. A chain starts only when the cards it needs are learned. The checker verifies this order. He can also pin any research card, and the corner then shows what the card costs.</p>
<div class="panel scroll"><div id="q-start" style="display:flex;gap:10px;align-items:stretch;min-width:max-content"></div></div>
<h3 style="margin-top:18px">Chains by branch</h3>
<div class="grid" id="q-chains" style="gap:10px"></div>

<h2>The quest tracker</h2>
<p class="muted">One pinned quest in a corner. He chooses it. He can hide it.</p>
<div class="panel" style="max-width:460px"><div id="trk"></div></div>

<h2>What gets saved</h2>
<div class="grid g3">
 <div class="panel"><h3>Counters (new)</h3><p class="mono">stats: placed, mined, crafted, made[]</p><p class="muted">Three integers and a list of the blocks he has crafted at least once (about 322 short names at most). They drive ${S.achievementsNeedNewState} stickers, 4 first-make stickers and the make quests.</p></div>
 <div class="panel"><h3>Stickers</h3><p class="mono">stickers: [ids]</p><p class="muted">A list of earned ids, about ${S.achievements} short names at most.</p></div>
 <div class="panel"><h3>Quests</h3><p class="mono">quests: done[], pinned</p><p class="muted">Done ids and the pinned one. In multiplayer these ride in the player extras the server already stores as opaque data (256 KiB cap). Not checked: the cloud save API schema.</p></div>
</div>
</div>
<script>${SHARED_JS}
const ART=${JSON.stringify(ART)};
const RS=${JSON.stringify(ART_RS)};
const qNode=q=>{const m=q.id.match(/^[a-z]+_(.+)_(gather|learn)$/);return m?m[1]:null};
const qImg=(q,c)=>{const n=qNode(q);return n&&RS[n]?el('img',{class:'stk '+(c||''),src:RS[n],alt:'',style:'width:'+(c==='lg'?'56px':'28px')+';height:'+(c==='lg'?'56px':'28px')}):ico(q.icon,c)};
const stk=(a,c='')=>ART[a.id]?el('img',{class:'stk '+c,src:ART[a.id],alt:a.label,loading:'lazy'}):ico(a.icon,'lg');
const AG=DATA.agroups,ACH=DATA.achievements,Q=DATA.quests;
const gsel=$('#ag');Object.entries(AG).forEach(([k,g])=>gsel.append(el('option',{value:k},g.label)));
const how=a=>({pickaxe:'reads tools',branch:'reads research',scholar:'reads research',collect:'reads held blocks',variety:'reads held blocks',made:'reads crafted list',counter:'new counter'})[a.rule.kind];
function drawA(){const f=gsel.value;const box=$('#stk');box.replaceChildren();let n=0;
for(const a of ACH){if(f&&a.group!==f)continue;n++;
const blocks=(a.rule.blocks||[]).map(b=>Array.isArray(b)?(b.find(x=>ICONS[x])||b[0]):b);
box.append(el('div',{class:'panel',style:'display:grid;gap:8px;align-content:start'},el('div',{style:'display:flex;gap:12px;align-items:center'},stk(a),el('div',{},el('b',{},a.label),el('div',{class:'muted',style:'font-size:13px'},a.line))),blocks.length?el('div',{class:'chips'},blocks.slice(0,16).map(b=>el('span',{title:LAB(b)},ico(b,'sm')))):null,el('div',{style:'display:flex;gap:6px;flex-wrap:wrap'},el('span',{class:'chip',style:'padding-left:8px'},AG[a.group].label),el('span',{class:'chip',style:'padding-left:8px;'+(a.rule.kind==='counter'?'background:var(--warn-soft);color:var(--warn);border-color:transparent':'')},how(a)))))}
$('#acnt').textContent=n+' stickers'}
gsel.addEventListener('change',drawA);drawA();
// sticker page mock
(function(){const m=$('#stk-mock');const pick=['pick_1','pick_2','pick_3','pick_4','col_wool','col_ores','master_stone','master_wood','scholar_10','placed_100','mined_1000','first_diamond'];const earned=new Set(['pick_1','pick_2','pick_3','master_wood','scholar_10','placed_100','first_diamond']);
const prog={col_wool:'11 / 16',col_ores:'6 / 8',master_stone:'7 / 12',pick_4:'',mined_1000:'640 / 1,000'};
const g=el('div',{class:'grid',style:'grid-template-columns:repeat(auto-fill,minmax(120px,1fr))'});
pick.forEach(id=>{const a=ACH.find(x=>x.id===id);const e=earned.has(id);const im=stk(a,'lg');if(!e)im.style.filter='brightness(0) opacity(.3)';
g.append(el('div',{class:'panel',style:'text-align:center;padding:12px 8px;'+(e?'border-color:var(--accent)':'')},im,el('div',{style:'font-weight:700;font-size:13px;margin-top:6px'},e?a.label:'?'),el('div',{class:'mono muted',style:'font-size:12px'},e?'✓':(prog[id]||a.label))))});
m.append(g)})();
// block book mock
(function(){const m=$('#book-mock');const names=['stone','granite','diorite','andesite','tuff','calcite','deepslate','dirt','sand','gravel','clay','snow_block','oak_log','oak_planks','birch_planks','glass','white_wool','red_wool','blue_wool','bricks','stone_bricks','cobblestone','coal_ore','iron_ore','gold_ore','diamond_ore','magenta_concrete','cyan_glazed_terracotta','netherrack','obsidian','sea_lantern','pumpkin','sponge','tube_coral_block','copper_block','purple_stained_glass'];
const held=new Set(['stone','granite','diorite','dirt','sand','gravel','oak_log','oak_planks','glass','white_wool','red_wool','cobblestone','coal_ore','iron_ore','stone_bricks','bricks','clay','snow_block','blue_wool']);
const head=el('div',{style:'display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:10px'},el('b',{},'Sample page (the real book groups by family)'),el('span',{class:'mono'},held.size+' / '+names.length+' shown (376 in all; 4 blocks no world makes are hidden)'));
const g=el('div',{style:'display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:8px'});
names.forEach(n=>{const e=held.has(n);const im=ico(n,'lg');im.style.width='40px';im.style.height='40px';if(!e)im.style.filter='brightness(0) opacity(.28)';g.append(el('div',{style:'text-align:center;padding:8px 2px;border:1px solid '+(e?'var(--accent)':'var(--line)')+';border-radius:8px;background:var(--surface)'},im,el('div',{style:'font-size:11px;margin-top:4px;min-height:28px;color:'+(e?'var(--fg)':'var(--muted)')},e?LAB(n):'?')))});
m.append(head,g)})();
// onboarding chain
const goalChip=g=>g.kind==='have'?el('span',{class:'chip',title:g.any.map(LAB).join(', ')},ico(g.icon,'sm'),g.n+'× '+g.label):g.kind==='made'?el('span',{class:'chip'},ico(g.icon,'sm'),'make '+g.label):g.kind==='learn'?el('span',{class:'chip'},'learn: '+DATA.nodes.find(n=>n.id===g.research).label):g.kind==='pickaxe'?el('span',{class:'chip'},'pickaxe tier '+g.tier):el('span',{class:'chip'},'mine '+g.n.toLocaleString('en-US')+' blocks');
const st=$('#q-start');Q.filter(q=>q.group==='start').forEach((q,i,arr)=>{st.append(el('div',{class:'panel',style:'padding:10px 12px;min-width:128px;text-align:center'},el('div',{class:'mono muted',style:'font-size:11px'},'Step '+(i+1)),ico(q.icon,'lg'),el('div',{style:'font-weight:700;font-size:13px;margin-top:4px'},q.label),el('div',{style:'margin-top:6px;display:flex;justify-content:center'},goalChip(q.goal[0]))));if(i<arr.length-1)st.append(el('div',{style:'align-self:center;color:var(--muted);font-size:20px'},'→'))});
// chains
const CH={};Q.filter(q=>!['start','goals'].includes(q.group)).forEach(q=>(CH[q.group]??=[]).push(q));
const CL={wood:'wood',stone:'stone',work:'work',garden:'garden',ice:'ice',metal:'metal',color:'color',gold:'metal',nether:'nether',end:'end',light:'light',ocean:'ocean'};
$('#q-chains').append(...Object.entries(CH).map(([k,qs])=>{const b=DATA.branches[CL[k]];return el('div',{class:'panel scroll',style:'border-left:4px solid '+b.color},el('div',{style:'display:flex;gap:10px;align-items:center;min-width:max-content'},el('b',{style:'min-width:92px'},b.label+(k==='gold'?' (2)':'')),qs.map((q,i)=>[el('div',{style:'display:flex;gap:6px;align-items:center;padding:4px 8px;border:1px solid var(--line);border-radius:6px;font-size:13px'},qImg(q,'sm'),q.label),i<qs.length-1?el('span',{class:'muted'},'→'):null])))}));
// tracker mock
(function(){const q=Q.find(x=>x.id==='stone_stone_polish_learn');const node=DATA.nodes.find(n=>n.id===q.card);const t=$('#trk');
t.append(el('div',{style:'display:flex;gap:10px;align-items:center'},qImg(q,'lg'),el('div',{},el('b',{},q.label),el('div',{class:'muted',style:'font-size:12px'},'Pinned. The rows are the card cost.'))));
const have={granite:6,diorite:3,andesite:6,crafting_table:0};
node.needs.forEach(g=>{const h=Math.min(g.n,have[g.any[0]]??0);t.append(el('div',{style:'display:grid;grid-template-columns:24px 1fr auto;gap:8px;align-items:center;margin-top:8px'},ico(g.icon,'sm'),el('div',{style:'height:10px;background:var(--surface2);border-radius:3px;overflow:hidden'},el('div',{style:'height:100%;width:'+(h/g.n*100)+'%;background:'+(h>=g.n?'var(--ok)':'var(--accent)')})),el('span',{class:'mono',style:'font-size:12px'},h+' / '+g.n)))})})();
</script>`;
}

writeFileSync(`${SCR}/design/overview.html`, overview());
writeFileSync(`${SCR}/design/stickers.html`, stickers());
writeFileSync(`${SCR}/design/research.html`, research());
writeFileSync(`${SCR}/design/recipes.html`, recipes());
for (const f of ['overview', 'research', 'recipes', 'stickers']) console.log(f, Math.round(readFileSync(`${SCR}/design/${f}.html`).length / 1024), 'KB');
