# Map

**M** opens a full-screen map of the whole world, in solo and in multiplayer, so the player can see
where things are and where to go. It is a modal screen like
the inventory: it frees the mouse (the game menu does not open), the game's keys stop while it is
up, and solo play pauses (multiplayer keeps going). **M** or **Esc** (or the ✕) closes it and takes
the mouse back.

## What it shows

- **North up**, one pixel per column of the 512 × 512 world, inside a white border at the world's
  edge. Each column has the colour of its highest block (the minimap's colours,
  `colorTableFromAtlas`); water and lava are drawn at 70 % over what lies under them.
- **Hill shading:** a column higher than its north-west neighbour is lit, a lower one shaded (6 %
  per block, at most 35 %), like a paper map with the sun in the north-west. Water stays flat.
- **The whole world:** a worker generates every chunk from the seed, exactly as the game would, and
  the map draws it; nearest chunks first, with "Drawing the whole world… 37 %" at the top until it
  is done (a few seconds). Chunks the player has loaded are drawn from the live world instead, so
  they show the edits; the generated picture never paints over them.
- **Fog:** only until the worker reaches it: a slate fog with a faint diagonal hatch, apart from
  the darker area outside the world.
- **You:** a white arrow pointing where you look, with a soft pulse.
- **Friends** (multiplayer): their character's face in a square of their colour, with their name
  under it (🤖 for a bot).
- **Geotags** (multiplayer): the visible tags bots have set, as rectangles of the box's footprint in a colour per
  type, labelled once you zoom in; a box across the east–west seam is drawn as two rectangles. See
  [`geotags.md`](geotags.md). The site draws them only if the server sent `welcome.tags` and `mc.hideGeotags` is not `1`.
- **Kingdoms** (multiplayer): each kingdom's footprint in its owner's colour (two rectangles across the east–west seam),
  labelled "Kingdom of {name}" at every zoom, under the player markers; a label that would overlap one already drawn
  is skipped. The minimap draws them too, with the label upright at the centre. See [`kingdoms.md`](kingdoms.md).
- **Top left:** the world's name, and the coordinates under the mouse (`X 123 · Z 456`).
- **Top right:** a compass. **Right side:** zoom in, zoom out, ◎ back to me, ✕ close.
- **Bottom:** "Drag to move · Scroll to zoom · M to close".

## Moving around

- **Drag** with the left button: the ground follows the mouse.
- **Scroll** to zoom around the mouse (the point under it stays put); a double-click zooms in ×2;
  **+** / **-** and the buttons zoom around the centre; the arrow keys pan.
- Zoom runs from the whole world on screen to 16 pixels per block. The centre never leaves the
  world, so the map can't get lost. Chunk lines appear from 6 pixels per block.
- The map opens centred on you at 2 pixels per block (most of the world on screen); ◎ comes back to
  you at 4 or closer.

## How the picture is kept

`WorldMapImage` (`src/ui/world-map-model.ts`) holds one RGBA pixel and one height per column. A
loaded chunk is painted when it is first seen and again whenever its `rev` changes; an unloaded
chunk keeps its last picture. Painting reuses the minimap's `ColumnCache` (highest block, the
floor under a liquid, and now the top's height for the shading).

The game loop paints one loaded chunk every 100 ms while the map is closed, and up to 8 per frame
while it is open (plus up to 64 at once when it opens), nearest to the player first.

The rest comes from `src/ui/map.worker.ts`: 10 s into the game (or at once if the map is opened
before), it generates each chunk with `generateChunk` (`src/ui/world-map-gen.ts`, the same
generator and version as the world, so the picture matches), reduces it to its column summary and
posts it; `WorldMapImage.paintGenerated` draws it unless a loaded chunk already has. Each column's
unshaded colour is kept, so when a chunk arrives its east and south neighbours' edge columns are
re-shaded (the chunks come in any order). In multiplayer the worker is also given the server overlay
(`ChunkOverlay.flatCells`, read when it starts) and applies it to each chunk it generates, so what
friends and bots built shows before this session flew over it; edits made after that start, in
chunks never loaded, wait for the chunk to load. Nothing is saved; a new session
draws it again.

The screen is `src/ui/world-map.ts` (`WorldMap`); the pan/zoom maths is pure and unit tested in
`src/ui/world-map-model.test.ts`. Its z-index sits above the inventory and under the game menu,
the multiplayer toasts and the leaving countdown, so a friend's message still shows over it.

## Keys

M is `toggleMap` and V is `toggleVoice` (talking moved from M to V when the map arrived); both are
rebindable in Options.

**Letter keys follow the keyboard layout.** The actions named after a letter (M map, I inventory, E
TNT, C lamp colour, F fly, P pickaxe, V talk; `LETTER_ACTIONS` in `src/game/input-gate.ts`) fire
on the key that *types* that letter, so M works on an AZERTY keyboard (where it sits on QWERTY's
`;`), and the key at QWERTY's M position (AZERTY `,`) does not open the map. Movement, jump and the
hotbar digits stay physical: on AZERTY, walking is Z Q S D. The Controls view shows the letters the
keyboard prints when the browser can tell (Chromium's Keyboard Map API). A layout that types no
Latin letter keeps the physical position. Options records a letter action as the letter typed. While the map is open, `shouldHandleKey` lets only `toggleMap` through, and
the map cannot open behind the I screen, the colour picker or the game menu. `PauseState.mapOpen`
counts as owning the screen, so freeing the mouse for the map never opens the game menu.

## Tests

- Unit: `world-map-model.test.ts` (painting, keeping, repainting by `rev`, shading, fog; view
  maths: inverse transforms, zoom around the cursor, clamping, drag, the arrow's heading),
  `input-gate.test.ts` and `pause-model.test.ts` (the map's key gate and pause rules).
- End to end: `E15` in `scripts/mp-e2e.ts` opens the map with M (no game menu), checks it is
  centred on the player with their chunk loaded, that the worker draws all 1,024 chunks (far
  corners terrain, not fog; also checked on the zoomed-out canvas), that an AZERTY M opens and
  closes it while AZERTY `,` does not, that B's name is
  drawn, that the wheel zooms in and a drag moves the view, that W does not walk, that − zooms
  out to the whole world and ◎ comes back, that Esc closes it without the game menu, and that M
  does nothing behind the I screen. It saves `e15-map.png` and `e15-map-world.png`.

## Not done

- No markers or waypoints you can place (bots can set geotags, [`geotags.md`](geotags.md); a player cannot), no legend of blocks.
