# AI art: the sticker badges and the research emblems

This file is the record of the 116 generated images of the earn layer (earn-every-block, plan 7). It says how the images were made, how they were
processed, and where the files are. The block textures are a different set: they stay CC BY-SA 4.0 and are credited in `CREDITS.md`.
The 1024 px originals are NOT in git (139 MB; they sit in `docs/superpowers/specs/earn-blocks-draft/art-source/`, ignored through `.git/info/exclude`). `npm run earn-art` needs them: it cannot run from a fresh clone.

**Legal status of generated images: to be recorded by Julien.**

This file does not state a licence for these images. The question is open (open question (d) of the spec,
`docs/superpowers/specs/2026-10-18-earn-every-block-design.md` section 6). Do not copy a licence line from another file into this one.

## What the images are

- 58 sticker badges: one per sticker of the Stickers screen. The file name is `st_<sticker id>`. The ids are in `src/data/earn/achievements.earn.data.ts`.
- 58 research emblems: one per card of the research tree. The file name is `rs_<research id>`. That is the 54 earn cards
  (`src/data/earn/research.earn.data.ts`) and the 4 Wide Placing cards `shape_2x4`, `shape_4x4`, `shape_4x10` and `shape_10x10` (`src/data/research.data.ts`).
- The game draws a badge on the Stickers screen, and an emblem on the research cards, the research tree and the quest tracker. When a file is missing,
  the screen draws the block icon as before.

## How they were made

- Model: `gpt-image-2.5-flare`, called through the OpenAI images API (`images.generate`).
- Settings for every image: size 1024x1024, quality `medium`, transparent background, PNG output, one image per call.
- Dates: 2026-10-18 and 2026-10-19. The file times of the 116 originals are 2026-10-18, 22:56 to 23:03, local time.
- Three test images (a pickaxe, a rainbow and a diamond) were made first to choose the style. They are not part of the 116 and are not kept here.
- Scripts (outside git, next to the originals): `gen.mjs` makes one image, `batch.mjs` makes the 58 badges (5 calls at the same time),
  `batch2.mjs` makes the 58 emblems (6 calls at the same time). A failed call is tried again, up to 3 times in all.
  The API key is read from a local file at run time. It is not recorded here and not in the scripts.
- Each prompt is the style prompt, then the subject line of the image, in one string. The text below is copied from the scripts.

### Style prompt of the badges (`st_*`)

> A cute round sticker badge icon for a children's voxel building game. Chunky blocky voxel style with soft rounded edges, bold clean shapes, bright saturated colors, subtle highlights, a thick white sticker outline and a soft drop shadow, centered, no text, no letters, plain transparent background. Subject: *<subject line>*

Subject lines that end with "with a small shiny golden star above it." are the 11 Master badges (`st_master_*`). The text of each line is the full text that was sent.

### Style prompt of the emblems (`rs_*`)

> A cute emblem icon for a research card in a children's voxel building game. Chunky blocky voxel style with soft rounded edges, bold clean shapes, bright saturated colors, subtle highlights, and a soft glowing halo of light behind the subject that feels like a discovery. Centered, no text, no letters, no frame, no white outline, plain transparent background. Subject: *<subject line>*

## How they were processed

The script `scripts/earn-art-process.ts` (`npm run earn-art`) turns each 1024 px PNG into a 128 px WebP:

1. Read the PNG. Find the box of the pixels with alpha above 8, and crop to that box.
2. Pad to a square with transparent borders, so the picture stays centred and keeps its shape.
3. Resize to 128 x 128 with the Lanczos filter.
4. Write a WebP file with quality 84, effort 6 and the alpha channel kept.

The script refuses to run when an expected original is missing, and refuses to write a file above 40 KB. Run twice, it writes the same bytes.
The 116 files are about 1 MB in all (the largest is about 10 KB). The test `src/assets/earn/earn-art-files.test.ts` checks that every file
is a 128 x 128 WebP with alpha, under 40 KB.

**Known clip.** In the 1024 px originals, the badges `st_col_ores` and `st_col_wool` are already cut by the edge of the canvas. The processing
keeps that clip. A few other originals touch the edge with a small part of their outline or glow (`st_master_stone`, `st_master_wood`,
`st_placed_1000`, `rs_metal_weather`, `rs_ocean_buried`, `rs_stone_sand`, `rs_wood_strip`, `rs_work_books`). To fix a clip, generate the image
again with a smaller subject, and run `npm run earn-art`.

## Where the files are

- The 128 px files that the game ships: `src/assets/earn/stickers/<id>.webp` and `src/assets/earn/research/<id>.webp`. They are in git.
  `src/ui/earn-art.ts` loads them as hashed assets (the only `import.meta.glob` for them; data files hold the names only).
- The 1024 px originals and the three scripts: `docs/superpowers/specs/earn-blocks-draft/art-source/` (116 PNG files, about 139 MB).
  They are **not in git** (listed in `.git/info/exclude`). Never commit them. Git does not hold them: keep a backup yourself.
  To make the WebP files again: `npm run earn-art`, or `npm run earn-art -- <folder of the originals>`.

## The 58 sticker badges

| Original | Shipped file (`src/assets/earn/`) | Subject line |
|---|---|---|
| st_pick_1.png | stickers/pick_1.webp | a wooden pickaxe made of oak planks, simple and friendly. |
| st_pick_2.png | stickers/pick_2.webp | a pickaxe with a grey cobblestone head and a wooden handle. |
| st_pick_3.png | stickers/pick_3.webp | a pickaxe with an orange copper head and a wooden handle. |
| st_pick_4.png | stickers/pick_4.webp | a shiny iron pickaxe with a wooden handle. |
| st_pick_5.png | stickers/pick_5.webp | a pickaxe with a bright golden head and a wooden handle, sparkling. |
| st_pick_6.png | stickers/pick_6.webp | a pickaxe with a sparkling cyan diamond head and a wooden handle. |
| st_pick_7.png | stickers/pick_7.webp | a large pickaxe with a glowing green emerald head and a golden handle, magical sparkles. |
| st_master_wood.png | stickers/master_wood.webp | a blocky oak tree with square leaves and a brown trunk with a small shiny golden star above it. |
| st_master_stone.png | stickers/master_stone.webp | a neat stack of grey stone bricks with a small shiny golden star above it. |
| st_master_color.png | stickers/master_color.webp | a pile of colorful wool blocks (red, yellow, blue, green) with a blocky paintbrush with a small shiny golden star above it. |
| st_master_ice.png | stickers/master_ice.webp | a glossy light-blue ice block with a snowflake on it with a small shiny golden star above it. |
| st_master_metal.png | stickers/master_metal.webp | a stack of an iron block, a gold block and a copper block with a small shiny golden star above it. |
| st_master_nether.png | stickers/master_nether.webp | a red netherrack block with glowing orange lava cracks with a small shiny golden star above it. |
| st_master_end.png | stickers/master_end.webp | purple and cream end-stone blocks with a glowing purple sparkle with a small shiny golden star above it. |
| st_master_light.png | stickers/master_light.webp | a glowing sea lantern block shining warm light rays with a small shiny golden star above it. |
| st_master_garden.png | stickers/master_garden.webp | an orange pumpkin and a green melon with a leaf with a small shiny golden star above it. |
| st_master_ocean.png | stickers/master_ocean.webp | pink and blue coral blocks with a cute starfish with a small shiny golden star above it. |
| st_master_work.png | stickers/master_work.webp | a wooden crafting table with a small hammer on top with a small shiny golden star above it. |
| st_scholar_1.png | stickers/scholar_1.webp | an open book with a small sparkle rising from its pages. |
| st_scholar_10.png | stickers/scholar_10.webp | a neat stack of three colorful books with a pencil on top. |
| st_scholar_25.png | stickers/scholar_25.webp | a wooden bookshelf block full of books, wearing a tiny graduation cap. |
| st_scholar_all.png | stickers/scholar_all.webp | a glowing golden book with a little gold crown floating above it, magical sparkles. |
| st_col_wool.png | stickers/col_wool.webp | a rainbow arch made of stacked colorful wool blocks in red, orange, yellow, green, blue and purple. |
| st_col_concrete.png | stickers/col_concrete.webp | a stack of bright concrete blocks in many colors with a small paint roller. |
| st_col_terracotta.png | stickers/col_terracotta.webp | colorful terracotta blocks in orange, red, blue and green next to a small brick kiln. |
| st_col_glazed.png | stickers/col_glazed.webp | a shiny glazed terracotta tile with a colorful swirling pattern in blue, white and yellow. |
| st_col_glass.png | stickers/col_glass.webp | a stained glass window made of colorful square panes in red, blue, green and yellow, glowing. |
| st_col_planks.png | stickers/col_planks.webp | a stack of wooden planks in many different wood colors: light birch, dark oak, orange acacia, pink cherry. |
| st_col_rocks.png | stickers/col_rocks.webp | a pile of different stone cubes: grey stone, pink granite, white diorite, dark deepslate. |
| st_col_ores.png | stickers/col_ores.webp | a row of ore blocks with sparkling specks: coal, iron, gold, diamond, emerald, redstone and lapis. |
| st_col_reef.png | stickers/col_reef.webp | a happy coral reef of blocky coral in pink, blue, purple, red and yellow. |
| st_col_copper.png | stickers/col_copper.webp | four copper blocks in a row going from shiny orange to green, showing copper aging. |
| st_col_light.png | stickers/col_light.webp | four glowing lamps in warm yellow, blue-white, green and pink, shining. |
| st_col_nether.png | stickers/col_nether.webp | a red netherrack block, a brown soul sand block and a glowing magma block together. |
| st_col_boom.png | stickers/col_boom.webp | a cute cartoon TNT block with a lit fuse, surrounded by confetti stars, friendly and fun, not scary. |
| st_col_gadget.png | stickers/col_gadget.webp | a grey dispenser block with a few little gears and a note block beside it. |
| st_var_50.png | stickers/var_50.webp | a small wooden treasure chest open and filled with colorful assorted blocks. |
| st_var_150.png | stickers/var_150.webp | a big golden treasure chest overflowing with many colorful blocks and sparkles. |
| st_var_300.png | stickers/var_300.webp | a glass display case on a pedestal holding a shining block, like a museum exhibit. |
| st_placed_100.png | stickers/placed_100.webp | a small red brick wall being built, with a little trowel. |
| st_placed_1000.png | stickers/placed_1000.webp | a cozy little house built from brick and wood blocks with a chimney. |
| st_placed_10000.png | stickers/placed_10000.webp | a grand blocky castle with towers and a flag, built from stone bricks. |
| st_mined_1.png | stickers/mined_1.webp | a single dirt block with a small wooden pickaxe stuck in it. |
| st_mined_1000.png | stickers/mined_1000.webp | a pile of broken stone cubes next to a stone pickaxe. |
| st_mined_20000.png | stickers/mined_20000.webp | a friendly cartoon mole wearing a tiny yellow helmet popping out of a block. |
| st_crafted_1.png | stickers/crafted_1.webp | a wooden crafting table with a sparkle, first creation. |
| st_crafted_50.png | stickers/crafted_50.webp | a crafting table with a hammer and a few finished colorful blocks beside it. |
| st_crafted_500.png | stickers/crafted_500.webp | a workshop corner with a crafting table, a furnace and a smithing table together. |
| st_first_iron.png | stickers/first_iron.webp | a stone block with shiny beige-and-pink iron ore specks, sparkling. |
| st_first_gold.png | stickers/first_gold.webp | a stone block with bright gold ore nuggets, sparkling. |
| st_first_diamond.png | stickers/first_diamond.webp | a stone block with big sparkling cyan diamond ore crystals. |
| st_first_emerald.png | stickers/first_emerald.webp | a big sparkling green emerald gem with a gold shine, like friendly eyes. |
| st_first_amethyst.png | stickers/first_amethyst.webp | a cluster of purple amethyst crystals growing from a rock, glowing. |
| st_deep_diver.png | stickers/deep_diver.webp | a dark deepslate block with a small glowing torch and a big arrow pointing down. |
| st_first_glass.png | stickers/first_glass.webp | a clear glass block with white sparkle highlights. |
| st_first_bricks.png | stickers/first_bricks.webp | a stack of red bricks with a little furnace flame beside it. |
| st_first_obsidian.png | stickers/first_obsidian.webp | a dark purple-black obsidian block with glowing purple specks. |
| st_first_netherite.png | stickers/first_netherite.webp | a dark brown-black netherite block with golden shine lines, rare and precious. |

## The 58 research emblems

| Original | Shipped file (`src/assets/earn/`) | Subject line |
|---|---|---|
| rs_wood_strip.png | research/wood_strip.webp | a blocky axe next to an oak log that is half stripped, pale wood showing under the bark. |
| rs_wood_bark.png | research/wood_bark.webp | a rough oak log cube with bark on every side, with leaves sprouting. |
| rs_wood_graft.png | research/wood_graft.webp | two different small blocky trees (an oak and a cherry tree) joined by one twig, green sparkles at the join. |
| rs_wood_rare.png | research/wood_rare.webp | shimmering dark oak and jungle logs with a rare glow and sparkles. |
| rs_wood_leaves.png | research/wood_leaves.webp | leaf blocks in green and pink flowering azalea, with a tiny watering sparkle. |
| rs_wood_bamboo.png | research/wood_bamboo.webp | a bundle of green bamboo stalks and golden bamboo planks. |
| rs_stone_cut.png | research/stone_cut.webp | a grey stone block being cut into bricks by a small chisel. |
| rs_stone_polish.png | research/stone_polish.webp | shiny polished granite, diorite and andesite blocks with a sparkle and a soft cloth. |
| rs_stone_kiln.png | research/stone_kiln.webp | a small brick kiln with a warm fire and fresh red bricks. |
| rs_stone_mud.png | research/stone_mud.webp | brown mud blocks and mud bricks with a little wooden bucket. |
| rs_stone_sand.png | research/stone_sand.webp | a cut sandstone block with a neat pattern next to a red sandstone block. |
| rs_stone_quartz.png | research/stone_quartz.webp | bright white quartz blocks, one a pillar, sparkling. |
| rs_stone_sea.png | research/stone_sea.webp | teal prismarine blocks with floating bubbles under water light. |
| rs_stone_resin.png | research/stone_resin.webp | glowing orange amber resin bricks with golden shine. |
| rs_stone_deep.png | research/stone_deep.webp | dark deepslate tiles and bricks with a cool blue shine. |
| rs_stone_tuff.png | research/stone_tuff.webp | grey-green tuff bricks stacked neatly with chisel marks. |
| rs_stone_obsidian.png | research/stone_obsidian.webp | a black-purple obsidian block with a purple glow, a drop of lava and a drop of water meeting above it. |
| rs_stone_sculk.png | research/stone_sculk.webp | a dark sculk block with soft glowing blue tendrils, spooky but cute. |
| rs_color_weave.png | research/color_weave.webp | a wooden loom weaving white wool, with a little wool cube. |
| rs_color_mix.png | research/color_mix.webp | a red wool cube and a blue wool cube merging into a purple wool cube with a friendly paint splash. |
| rs_color_kiln.png | research/color_kiln.webp | colorful terracotta blocks in blue, orange and green sitting in front of a glowing kiln. |
| rs_color_glaze.png | research/color_glaze.webp | a shiny glazed terracotta tile with a swirling blue and white pattern and a glossy highlight. |
| rs_color_powder.png | research/color_powder.webp | piles of colorful concrete powder in red, yellow and blue shaped as cubes. |
| rs_color_concrete.png | research/color_concrete.webp | a solid lime-green concrete cube with a single water drop beside it. |
| rs_color_glass.png | research/color_glass.webp | a stained glass window of colorful square panes glowing with light. |
| rs_ice_work.png | research/ice_work.webp | a clear ice block and a dark tinted glass block with a snowflake and a sparkle. |
| rs_metal_smelt.png | research/metal_smelt.webp | a glowing furnace and a shiny iron block with a copper block. |
| rs_metal_precious.png | research/metal_precious.webp | a gold block, a blue lapis block and a red redstone block shining together. |
| rs_metal_gems.png | research/metal_gems.webp | a cut cyan diamond and a cut green emerald gem sparkling. |
| rs_metal_weather.png | research/metal_weather.webp | a copper block turning green on the edges with raindrops falling on it. |
| rs_metal_cut.png | research/metal_cut.webp | cut copper with a neat pattern, a copper grate and a glowing copper bulb. |
| rs_metal_aged.png | research/metal_aged.webp | old teal-green oxidized cut copper blocks with a fine pattern, calm and elegant. |
| rs_metal_netherite.png | research/metal_netherite.webp | a dark netherite block with golden shine lines, regal and rare, with a faint royal glow. |
| rs_nether_forge.png | research/nether_forge.webp | a red netherrack block and brown soul sand beside a roaring forge fire. |
| rs_nether_black.png | research/nether_black.webp | polished blackstone bricks with golden flecks. |
| rs_nether_brick.png | research/nether_brick.webp | a small wall of dark red nether bricks. |
| rs_nether_fungus.png | research/nether_fungus.webp | a crimson stem and a warped stem each with a glowing fungus cap. |
| rs_nether_fungus2.png | research/nether_fungus2.webp | a glowing orange shroomlight block with a warm light. |
| rs_nether_ore.png | research/nether_ore.webp | a nether gold ore block and a quartz ore block next to a glowing magma block. |
| rs_end_edge.png | research/end_edge.webp | a small floating end-stone island with purple purpur blocks in a starry dark sky. |
| rs_light_red.png | research/light_red.webp | a lamp block glowing warm with a red heart of light inside. |
| rs_light_frog.png | research/light_frog.webp | three glowing froglight blocks in yellow, green and pink. |
| rs_light_sea.png | research/light_sea.webp | a glowing sea lantern block with light rays, blue and white. |
| rs_garden_grow.png | research/garden_grow.webp | a small watering can, a pumpkin, a melon and a green sprout. |
| rs_garden_carve.png | research/garden_carve.webp | a carved pumpkin glowing from inside with a little carving knife. |
| rs_garden_bees.png | research/garden_bees.webp | a beehive block with dripping honey and a cute little bee. |
| rs_ocean_reef.png | research/ocean_reef.webp | a lively coral reef of pink, blue and purple coral blocks with a small fish. |
| rs_ocean_dead.png | research/ocean_dead.webp | pale grey dead coral blocks, quiet and a little sad but still cute. |
| rs_ocean_buried.png | research/ocean_buried.webp | a block of suspicious sand with a small brush and a gold glint inside. |
| rs_ocean_sponge.png | research/ocean_sponge.webp | a yellow sponge block with water drops. |
| rs_work_tools.png | research/work_tools.webp | a bundle of workshop blocks: a loom, a barrel and a smithing table. |
| rs_work_books.png | research/work_books.webp | a wooden bookshelf block full of books with a floating sparkle. |
| rs_work_machine.png | research/work_machine.webp | a dispenser block and an observer block with small gears. |
| rs_work_compass.png | research/work_compass.webp | a lodestone block with a floating compass needle pointing the way. |
| rs_shape_2x4.png | research/shape_2x4.webp | a flat grid of 2 by 4 small brick blocks being placed at once, with a glowing outline. |
| rs_shape_4x4.png | research/shape_4x4.webp | a flat grid of 4 by 4 brick blocks being placed at once, with a glowing outline. |
| rs_shape_4x10.png | research/shape_4x10.webp | a long flat grid of 4 by 10 brick blocks being placed at once, with a glowing outline. |
| rs_shape_10x10.png | research/shape_10x10.webp | a big square floor of 10 by 10 brick blocks being placed at once, with a glowing outline and sparkles. |
