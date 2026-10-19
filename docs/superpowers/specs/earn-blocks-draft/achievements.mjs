// Achievement design ("stickers"). Every rule reads state the game already saves, or one of three tiny new counters.
// kinds:
//   pickaxe  { tier }                    player.tools.owned has the tier           (existing state)
//   branch   { branch }                  every research of the branch is learned   (existing: player.research)
//   scholar  { n }                       n research cards learned                  (existing)
//   collect  { blocks:[name | [any-of names]] }  every entry's inventory key was touched (a touched key = he held it once). An array entry accepts any
//            of its names: plain and deepslate ores are different blocks, and worldgen v3 writes only some of them (never plain diamond or redstone).
//   variety  { n }                       n different blocks held once              (existing)
//   made     { block }                   the block was made by crafting at least once (stats.made, NEW). First-time makes use this, not a held key.
//   counter  { stat, n }                 stats.placed | stats.mined | stats.crafted (NEW: three integers in the player extras)
export const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const set = (suffix) => COLORS.map((c) => `${c}_${suffix}`);
const ore = (x) => [`${x}_ore`, `deepslate_${x}_ore`];

export const GROUPS = {
	tools: { label: 'Pickaxes', icon: 'iron_block', blurb: 'Climb the pickaxe ladder.' },
	learn: { label: 'Learning', icon: 'bookshelf', blurb: 'Finish a branch of the research tree.' },
	collect: { label: 'Collecting', icon: 'white_wool', blurb: 'Hold every block of a family once.' },
	build: { label: 'Building', icon: 'bricks', blurb: 'Place a lot. Place big.' },
	dig: { label: 'Digging and making', icon: 'stone', blurb: 'Mine and craft a lot.' },
};

export function buildAchievements(branches) {
	const A = [];
	const add = (id, label, icon, group, rule, line) => A.push({ id, label, icon, group, rule, line });
	// pickaxes
	const PICKS = [[1, 'Wood Pickaxe', 'oak_planks'], [2, 'Stone Pickaxe', 'cobblestone'], [3, 'Copper Pickaxe', 'copper_block'], [4, 'Iron Pickaxe', 'iron_block'], [5, 'Gold Pickaxe', 'gold_block'], [6, 'Diamond Pickaxe', 'diamond_block'], [7, 'Emerald Pickaxe', 'emerald_block']];
	for (const [t, l, i] of PICKS) add(`pick_${t}`, l, i, 'tools', { kind: 'pickaxe', tier: t }, `Craft the ${l}.`);
	// branches (each branch with at least one card)
	for (const [k, b] of Object.entries(branches)) if (k !== 'build') add(`master_${k}`, `${b.label} Master`, b.icon, 'learn', { kind: 'branch', branch: k }, `Learn every ${b.label} card.`);
	add('scholar_1', 'First Lesson', 'oak_planks', 'learn', { kind: 'scholar', n: 1 }, 'Learn your first card that costs something.');
	add('scholar_10', 'Student', 'oak_planks', 'learn', { kind: 'scholar', n: 10 }, 'Learn 10 research cards.');
	add('scholar_25', 'Scholar', 'bookshelf', 'learn', { kind: 'scholar', n: 25 }, 'Learn 25 research cards.');
	add('scholar_all', 'Professor', 'lodestone', 'learn', { kind: 'scholar', n: 'all' }, 'Learn every research card that costs something.');
	// collections
	add('col_wool', 'Rainbow', 'magenta_wool', 'collect', { kind: 'collect', blocks: set('wool') }, 'Hold all 16 colors of wool.');
	add('col_concrete', 'Concrete Painter', 'lime_concrete', 'collect', { kind: 'collect', blocks: set('concrete') }, 'Hold all 16 concrete colors.');
	add('col_terracotta', 'Kiln Master', 'cyan_terracotta', 'collect', { kind: 'collect', blocks: ['terracotta', ...set('terracotta')] }, 'Hold every terracotta.');
	add('col_glazed', 'Glaze Gallery', 'purple_glazed_terracotta', 'collect', { kind: 'collect', blocks: set('glazed_terracotta') }, 'Hold all 16 glazed terracottas.');
	add('col_glass', 'Stained Glass Window', 'light_blue_stained_glass', 'collect', { kind: 'collect', blocks: set('stained_glass') }, 'Hold all 16 stained glass colors.');
	add('col_planks', 'All the Woods', 'cherry_planks', 'collect', { kind: 'collect', blocks: ['oak', 'birch', 'spruce', 'acacia', 'cherry', 'dark_oak', 'jungle', 'mangrove', 'pale_oak', 'bamboo', 'crimson', 'warped'].map((s) => `${s}_planks`) }, 'Hold planks of all 12 woods.');
	add('col_rocks', 'Rock Collector', 'granite', 'collect', { kind: 'collect', blocks: ['stone', 'granite', 'diorite', 'andesite', 'tuff', 'calcite', 'deepslate', 'dripstone_block', 'smooth_basalt', 'basalt', 'blackstone'] }, 'Hold 11 kinds of rock.');
	add('col_ores', 'Ore Hunter', 'diamond_ore', 'collect', { kind: 'collect', blocks: ['coal', 'iron', 'copper', 'gold', 'lapis', 'redstone', 'diamond', 'emerald'].map(ore) }, 'Hold all 8 ores.');
	add('col_reef', 'Reef Keeper', 'brain_coral_block', 'collect', { kind: 'collect', blocks: ['tube', 'brain', 'bubble', 'fire', 'horn'].flatMap((k) => [`${k}_coral_block`, `dead_${k}_coral_block`]) }, 'Hold all 10 corals, bright and gray.');
	add('col_copper', 'Copper Ages', 'oxidized_copper', 'collect', { kind: 'collect', blocks: ['copper_block', 'exposed_copper', 'weathered_copper', 'oxidized_copper'] }, 'Hold all 4 ages of copper.');
	add('col_light', 'Light Show', 'sea_lantern', 'collect', { kind: 'collect', blocks: ['lamp', 'redstone_lamp', 'sea_lantern', 'jack_o_lantern', 'shroomlight', 'ochre_froglight', 'verdant_froglight', 'pearlescent_froglight'] }, 'Hold 8 glowing blocks.');
	add('col_nether', 'Nether Tourist', 'netherrack', 'collect', { kind: 'collect', blocks: ['netherrack', 'soul_sand', 'blackstone', 'nether_bricks', 'crimson_stem', 'warped_stem', 'magma_block', 'ancient_debris'] }, 'Hold 8 blocks of the Nether.');
	add('col_boom', 'Big Bang', 'tnt', 'collect', { kind: 'collect', blocks: ['tnt', 'big_tnt', 'mega_tnt', 'tunnel_tnt', 'block_bomb', 'flatten_tnt', 'lake_tnt', 'fireworks'] }, 'Hold every kind of boom.');
	add('col_gadget', 'Gadgeteer', 'dispenser', 'collect', { kind: 'collect', blocks: ['smoker', 'blast_furnace', 'dropper', 'dispenser', 'observer', 'note_block', 'jukebox', 'target', 'crafter'] }, 'Hold all 9 gadget blocks.');
	add('var_50', 'Collector', 'chiseled_stone_bricks', 'collect', { kind: 'variety', n: 50 }, 'Hold 50 different blocks.');
	add('var_150', 'Big Collector', 'gold_block', 'collect', { kind: 'variety', n: 150 }, 'Hold 150 different blocks.');
	add('var_300', 'Museum', 'diamond_block', 'collect', { kind: 'variety', n: 300 }, 'Hold 300 different blocks.');
	// counters (new)
	for (const [n, l] of [[100, 'Builder'], [1000, 'Big Builder'], [10000, 'Master Builder']]) add(`placed_${n}`, l, 'bricks', 'build', { kind: 'counter', stat: 'placed', n }, `Place ${n.toLocaleString('en-US')} blocks.`);
	for (const [n, l] of [[1, 'First Dig'], [1000, 'Digger'], [20000, 'Mole']]) add(`mined_${n}`, l, 'stone', 'dig', { kind: 'counter', stat: 'mined', n }, n === 1 ? 'Mine your first block.' : `Mine ${n.toLocaleString('en-US')} blocks.`);
	for (const [n, l] of [[1, 'First Craft'], [50, 'Crafter'], [500, 'Workshop']]) add(`crafted_${n}`, l, 'crafting_table', 'dig', { kind: 'counter', stat: 'crafted', n }, n === 1 ? 'Craft your first block.' : `Craft ${n} times.`);
	// firsts: mining and crafting
	add('first_iron', 'Iron Found', 'iron_ore', 'dig', { kind: 'collect', blocks: [ore('iron')] }, 'Mine your first iron.');
	add('first_gold', 'Gold Found', 'gold_ore', 'dig', { kind: 'collect', blocks: [ore('gold')] }, 'Mine your first gold.');
	add('first_diamond', 'Diamonds!', 'diamond_ore', 'dig', { kind: 'collect', blocks: [ore('diamond')] }, 'Mine your first diamond.');
	add('first_emerald', 'Emerald Eyes', 'emerald_ore', 'dig', { kind: 'collect', blocks: [ore('emerald')] }, 'Mine your first emerald.');
	add('first_amethyst', 'Crystal Cave', 'amethyst_block', 'dig', { kind: 'collect', blocks: ['amethyst_block'] }, 'Find amethyst.');
	add('deep_diver', 'Deep Diver', 'deepslate', 'dig', { kind: 'collect', blocks: ['deepslate'] }, 'Dig down to the deepslate.');
	add('first_glass', 'Glassmaker', 'glass', 'dig', { kind: 'made', block: 'glass' }, 'Make glass.');
	add('first_bricks', 'Brick Baker', 'bricks', 'dig', { kind: 'made', block: 'bricks' }, 'Bake red bricks.');
	add('first_obsidian', 'Obsidian Maker', 'obsidian', 'dig', { kind: 'made', block: 'obsidian' }, 'Make obsidian.');
	add('first_netherite', 'Netherite!', 'netherite_block', 'dig', { kind: 'made', block: 'netherite_block' }, 'Make a netherite block.');
	return A;
}
