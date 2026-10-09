// Planet spec §A2: "the plan must re-verify by grep that the list is complete". This test IS that grep, kept
// forever: every source line that turns an x into a key, a chunk-local offset, a chunk index or a distance must be
// listed below — exact trimmed text, how many times it appears in that file, and the reason its x is canonical (or
// wrapped). A new raw-coordinate site fails here until it is wrapped or listed; a listed line that changed or went
// away fails too, so the list cannot go stale.
// Regenerate candidates with: AUDIT_PRINT=1 npx vitest run src/engine/world/coord-audit.test.ts
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The shapes that turn a coordinate into a key, an offset, a chunk index or a distance (gate-2 + re-gate audit list). */
const PATTERNS: RegExp[] = [
	/- chunk\.cx\b/, // chunk-local offset from a world x
	/\bcx \* 16\b/, // chunk origin
	/`\$\{x\},/, // "x,y,z" keys
	/\$\{[^}]*\},\$\{/, // any `${a},${b}` key: nx/ny/nz, w.x, cand.x, op[0] …
	/\bchunkAtWorld\(/, // lighting's raw-x chunk lookup: callers must pass canonical x
	/[xX]\)? \/ (16|CHUNK_SIZE_X)\b/, // world x → chunk x
	/% 512\b/, // hand-rolled wrap
	/Math\.abs\([^)]*cx/, // unwrapped chunk distance
	/\.inBounds\(/, // strict canonical guard: a caller that should resolve() instead treats the seam as a wall
	/\bchunkIndex(OrNeg)?\(/, // unwrapped chunk index: −1 / aliasing across the seam
	/\bchebyshev\(/, // ring distance: must pass `wraps`
	/\* 4096\b/, // numeric x·4096 + z keys
	/Math\.hypot\([^)]*\.x -/, // straight-line x distance: the long way round across the seam
];

/** Not audited: the generator works on canonical chunk coordinates in its own frame; dev tools never ship. */
const SKIP_DIRS = ['src/engine/world/v3/', 'src/dev/'];

/** One row per distinct trimmed line per file: exact text, how many times it occurs there, and why x is canonical. */
const ALLOWED: Array<{ file: string; line: string; count: number; why: string }> = [
	{"file": "src/ui/world-map-gen.ts", "line": "const d = ([cx, cz]: [number, number]) => Math.hypot(cx * 16 + 8 - px, cz * 16 + 8 - pz);", "count": 1, "why": "M map: only the order in which the worker generates chunks (nearest the player first); every chunk is generated either way, so a plain distance across the seam changes the draw order, not the result"},
	{"file": "src/ui/world-map-gen.ts", "line": "const own = edits.get(chunkIndex(cx, cz));", "count": 1, "why": "M map worker: cx is the canonical 0..31 chunk being generated (the grid loop), and the edits map is keyed by canonical overlay chunk index"},
	{"file": "src/ui/world-map-model.ts", "line": "const pcx = px / CHUNK_SIZE_X - 0.5;", "count": 1, "why": "M map: only sorts which loaded chunks are painted first within a frame budget; all of them get painted, so the seam affects paint order, never what is drawn"},
	{"file": "src/engine/render/far-land-tiles.ts", "line": "const pcx = Math.floor(camX / 16);", "count": 1, "why": "render-space camera chunk: tiles are placed at render x (camX is a render-space x); the column is canonicalised by tile selection before any index (RenderSpace.chunkX / canonical cx per column)"},
	{"file": "src/engine/render/far-land.ts", "line": "const o = ((cz * 16 + lz) * 512 + cx * 16) * 4;", "count": 1, "why": "cx is a 0..31 loop index over the 32x32 world-map grid, canonical by construction"},
	{"file": "src/engine/render/light-registry.ts", "line": "return `${x},${y},${z}`;", "count": 1, "why": "key of canonical x: loop.placeBlock/replaceBlock canonX first, remote ops are canonical"},
	{"file": "src/engine/render/player-anim.ts", "line": "const dist = Math.hypot(inp.x - lastX, inp.z - lastZ);", "count": 1, "why": "walk-cycle step length from render-space x (nearImageX feeds it via RenderSpace.renderX), not a world distance"},
	{"file": "src/engine/render/render-space.ts", "line": "return this.renderX(cx * 16 + 8) - 8;", "count": 1, "why": "RenderSpace.chunkX: renderX() (nearImageX) picks the image of the chunk centre; this is the canonicalising function"},
	{"file": "src/engine/render/renderer.ts", "line": "const d = Math.hypot(m.position.x + s.center.x - cam.x, m.position.z + s.center.z - cam.z) + base;", "count": 1, "why": "render-space distance for the bend margin: m.position.x was set by RENDER_SPACE.chunkX and cam.x is render space, so it is the near-image distance"},
	{"file": "src/engine/world/apply-remote.ts", "line": "if (!world.inBounds(x, y, z)) return { applied: false, oldId: null };", "count": 1, "why": "remote ops are canonical (server ValidateOps 0 <= x < 512): strict guard is correct"},
	{"file": "src/engine/world/coords.ts", "line": "const cx = Math.floor(x / CHUNK_SIZE_X);", "count": 1, "why": "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves"},
	{"file": "src/engine/world/coords.ts", "line": "export function chunkIndex(cx: number, cz: number): number {", "count": 1, "why": "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves"},
	{"file": "src/engine/world/coords.ts", "line": "export function chunkIndexOrNeg(cx: number, cz: number): number {", "count": 1, "why": "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves"},
	{"file": "src/engine/world/lighting.ts", "line": "const lx = x - chunk.cx * CHUNK_SIZE_X;", "count": 4, "why": "A2: every queue entry carries canonX-ed x (seeds from chunk base, neighbours via world.canonX, updateLightingAt canonX first), so chunkAtWorld and lx are canonical"},
	{"file": "src/engine/world/lighting.ts", "line": "const cx = Math.floor(x / CHUNK_SIZE_X);", "count": 1, "why": "A2: every queue entry carries canonX-ed x (seeds from chunk base, neighbours via world.canonX, updateLightingAt canonX first), so chunkAtWorld and lx are canonical"},
	{"file": "src/engine/world/lighting.ts", "line": "const lx = wx - chunk.cx * CHUNK_SIZE_X;", "count": 1, "why": "A2: every queue entry carries canonX-ed x (seeds from chunk base, neighbours via world.canonX, updateLightingAt canonX first), so chunkAtWorld and lx are canonical"},
	{"file": "src/engine/world/overlay.ts", "line": "const ci = chunkIndexOrNeg(cx, cz);", "count": 4, "why": "x comes canonical from apply-remote / loop.placeBlock (canonX first) or a canonical chunk; chunkIndexOrNeg returns -1 for any out-of-world cx so a stray x never aliases a real chunk"},
	{"file": "src/engine/world/overlay.ts", "line": "const cells = this.chunks.get(chunkIndex(c.cx, c.cz));", "count": 1, "why": "x comes canonical from apply-remote / loop.placeBlock (canonX first) or a canonical chunk; chunkIndexOrNeg returns -1 for any out-of-world cx so a stray x never aliases a real chunk"},
	{"file": "src/engine/world/shadows.brute.ts", "line": "const cx = Math.floor(ix / CHUNK_SIZE_X);", "count": 1, "why": "test oracle, interior chunks only"},
	{"file": "src/engine/world/world-map.ts", "line": "const bx = chunk.cx * 16, bz = chunk.cz * 16;", "count": 1, "why": "patchChunk: chunk.cx is the canonical cx of an existing Chunk object, so bx is a canonical map column"},
	{"file": "src/engine/world/world.ts", "line": "return chunkIndexOrNeg(this.canonCx(cx), cz);", "count": 1, "why": "A1: canonX / canonCx are applied first (chunkIndexOf wraps cx; get/set/ensure take canonX x), so inBounds and chunkIndexOrNeg see canonical values"},
	{"file": "src/engine/world/world.ts", "line": "const i = chunkIndexOrNeg(cx, cz);", "count": 1, "why": "A1: canonX / canonCx are applied first (chunkIndexOf wraps cx; get/set/ensure take canonX x), so inBounds and chunkIndexOrNeg see canonical values"},
	{"file": "src/engine/world/world.ts", "line": "if (!this.inBounds(x, y, z)) return AIR;", "count": 1, "why": "A1: canonX / canonCx are applied first (chunkIndexOf wraps cx; get/set/ensure take canonX x), so inBounds and chunkIndexOrNeg see canonical values"},
	{"file": "src/engine/world/world.ts", "line": "if (!this.inBounds(x, y, z)) return;", "count": 3, "why": "A1: canonX / canonCx are applied first (chunkIndexOf wraps cx; get/set/ensure take canonX x), so inBounds and chunkIndexOrNeg see canonical values"},
	{"file": "src/engine/world/world.ts", "line": "if (!this.inBounds(x, y, z)) return false;", "count": 1, "why": "A1: canonX / canonCx are applied first (chunkIndexOf wraps cx; get/set/ensure take canonX x), so inBounds and chunkIndexOrNeg see canonical values"},
	{"file": "src/game/blast-shapes.ts", "line": "const originId = world.inBounds(ox, oy, oz) ? world.getBlock(ox, oy, oz) : AIR;", "count": 1, "why": "A4: the blast origin comes from a canonical tntKey; the rest of the shape resolves"},
	{"file": "src/game/chunk-scheduler.ts", "line": "export function chebyshev(index: number, playerCx: number, playerCz: number, wraps = false): number {", "count": 1, "why": "chebyshev definition / call with wraps (A5)"},
	{"file": "src/game/chunk-scheduler.ts", "line": "for (const i of stream) items.push({ i, d: chebyshev(i, playerCx, playerCz, wraps), k: k++ });", "count": 1, "why": "chebyshev definition / call with wraps (A5)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const k = `${x},${y},${z}`;", "count": 2, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (this.orphansThisTick.has(`${x},${y},${z}`)) continue;", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (below === AIR && !drainedThisTick.has(`${x},${y - 1},${z}`)) {", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "flowSet.add(`${x},${y},${z}`);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const cx = Math.floor(fc.x / CHUNK_SIZE_X);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (!this.world.inBounds(x, y, z)) continue; // defence in depth: nothing lives outside the map", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const cx = Math.floor(x / CHUNK_SIZE_X);", "count": 3, "why": "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical (inBounds is defence in depth on canonical frontier cells)"},
	{"file": "src/game/loop.ts", "line": "const cx = Math.floor(x / 16), cz = Math.floor(z / 16);", "count": 2, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "return this.world.getChunk(cx, cz)?.get(x - cx * 16, y, z - cz * 16) ?? 0;", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "return Math.max(chunkDistX(Math.floor(x / 16), pcx, this.world.wraps), Math.abs(Math.floor(z / 16) - pcz)) <= DATA_RADIUS;", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "return chebyshev(i, Math.floor(this.player.position[0] / 16), Math.floor(this.player.position[2] / 16), this.world.wraps) <= MESH_RADIUS;", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const idx = chunkIndex(c.cx, c.cz);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "if (n && this.mountedChunks.has(chunkIndex(n.cx, n.cz))) {", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const idx = chunkIndex(cx, cz);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const edited = this.world.getChunk(Math.floor(x / 16), Math.floor(z / 16));", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const cx = Math.floor(wx / 16);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const lx = wx - cx * 16,", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "dirty.add(chunkIndex(c.cx, c.cz));", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const lx = x - cx * 16, lz = z - cz * 16;", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "dirty.add(chunkIndex(cx, cz));", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "shadow.set(chunkIndex(n.cx, n.cz), n);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const a = this.world.chunkIndexOf(Math.floor(this.world.canonX(anchor.x) / 16), Math.floor(anchor.z / 16));", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "if (chebyshev(i, pcx, pcz, this.world.wraps) > UNMOUNT_RADIUS) {", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "for (const i of this.streamSet) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.streamSet.delete(i);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "for (const i of this.shadowOnly) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.shadowOnly.delete(i);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "for (const i of this.bulkLane) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.bulkLane.delete(i);", "count": 1, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/loop.ts", "line": "const i = chunkIndex(c.cx, c.cz);", "count": 2, "why": "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first; ring distances pass world.wraps (chunkDistX / chebyshev); chunkIndex calls take cx from existing Chunk objects (canonical) or resolved cells"},
	{"file": "src/game/mp-spawn.ts", "line": "const key = world.canonX(bx) * 4096 + bz;", "count": 1, "why": "A6: key of canonX(bx); the cell was resolved (canonical) before the inBounds guard"},
	{"file": "src/game/mp-spawn.ts", "line": "if (!world.inBounds(x, y, z)) continue;", "count": 1, "why": "A6: key of canonX(bx); the cell was resolved (canonical) before the inBounds guard"},
	{"file": "src/game/tnt.ts", "line": "return `${x},${y},${z}`;", "count": 1, "why": "tntKey: detonate output and ignite hits are canonical (A1 raycast, A4)"},
	{"file": "src/main.ts", "line": "world.getChunk(Math.floor(x / 16), Math.floor(z / 16)) ? world.getBlock(x, y, z) : -1;", "count": 1, "why": "loadedBlock: getChunk/getBlock wrap (A1)"},
	{"file": "src/main.ts", "line": "let c = scratch.get(`${cx},${cz}`);", "count": 1, "why": "kingdoms deny restore (spec §6.3): the scratch-chunk key is the cx of worldToChunk(world.canonX(x)), canonical"},
	{"file": "src/main.ts", "line": "scratch.set(`${cx},${cz}`, c);", "count": 1, "why": "kingdoms deny restore (spec §6.3): the scratch-chunk key is the cx of worldToChunk(world.canonX(x)), canonical"},
	{"file": "src/main.ts", "line": "(x, z) => world.getChunk(Math.floor(x / CHUNK_SIZE_X), Math.floor(z / CHUNK_SIZE_Z)) !== undefined,", "count": 1, "why": "kingdoms deny restore isLoaded: deny cells are canonical (server-validated) and getChunk wraps cx (A1)"},
	{"file": "src/net/mp-sync.ts", "line": "this.touched.set(`${x},${y},${z}`, snap);", "count": 1, "why": "A4: record canonX-es first"},
	{"file": "src/ui/minimap-model.ts", "line": "const pcx = px / CHUNK_SIZE_X - 0.5;", "count": 1, "why": "window origin / lookup; getChunk wraps (A1), lx from a positive modulo"},
	{"file": "src/ui/minimap-model.ts", "line": "const cx = Math.floor(wx / CHUNK_SIZE_X);", "count": 1, "why": "window origin / lookup; getChunk wraps (A1), lx from a positive modulo"},
	{"file": "src/audio/game-audio.ts", "line": "const key = `${mi.x},${mi.y},${mi.z},${mi.durationMs}`;", "count": 1, "why": "mining key from loop.miningInfo(): a raycast hit, which A1 returns canonical"},
	{"file": "src/engine/render/face-highlight.ts", "line": "for (let i = 0; i < n; i++) key += `${RENDER_SPACE.renderX(cells[i].x)},${cells[i].y},${cells[i].z};`;", "count": 1, "why": "render-space cache key (renderX of a canonical cell): display only"},
	{"file": "src/engine/render/far-land.ts", "line": "const key = `${land ? 1 : 0},${iceOn ? 1 : 0},${Math.floor(cam.x / 4)},${Math.floor(cam.z / 4)},${Math.floor(cam.y / 8)},${mountedVersion},${this.mapVersion}`;", "count": 1, "why": "render cache / tile identity key over render-space tile indices: display only"},
	{"file": "src/engine/render/far-land.ts", "line": "const rk = `${Math.floor(p.ox / (16 * REGION))},${Math.floor(p.tz / REGION)}`;", "count": 1, "why": "render cache / tile identity key over render-space tile indices: display only"},
	{"file": "src/engine/render/far-land.ts", "line": "const sig = list.map((p) => `${p.tx},${p.tz},${p.ox},${p.step},${this.revOf(p)}`).join('|');", "count": 1, "why": "render cache / tile identity key over render-space tile indices: display only"},
	{"file": "src/engine/render/far-land.ts", "line": "const k = `${p.tx},${p.tz},${p.step},${this.revOf(p)}`;", "count": 1, "why": "render cache / tile identity key over render-space tile indices: display only"},
	{"file": "src/engine/render/renderer.ts", "line": "const k = `${chunk.cx},${chunk.cz}`;", "count": 1, "why": "mesh map key: chunk.cx / cz are canonical chunk indices, one mesh per chunk"},
	{"file": "src/engine/render/renderer.ts", "line": "const k = `${cx},${cz}`;", "count": 1, "why": "mesh map key: chunk.cx / cz are canonical chunk indices, one mesh per chunk"},
	{"file": "src/engine/world/lighting.ts", "line": "const chunk = chunkAtWorld(world, x, z);", "count": 4, "why": "A2: callers canonX the neighbour first and chunkAtWorld returns undefined for a raw x outside [0, 512)"},
	{"file": "src/engine/world/lighting.ts", "line": "const nchunk = chunkAtWorld(world, nx, nz);", "count": 4, "why": "A2: callers canonX the neighbour first and chunkAtWorld returns undefined for a raw x outside [0, 512)"},
	{"file": "src/engine/world/lighting.ts", "line": "export function chunkAtWorld(world: World, x: number, z: number): Chunk | undefined {", "count": 1, "why": "A2: callers canonX the neighbour first and chunkAtWorld returns undefined for a raw x outside [0, 512)"},
	{"file": "src/engine/world/lighting.ts", "line": "const chunk = chunkAtWorld(world, wx, wz);", "count": 1, "why": "A2: callers canonX the neighbour first and chunkAtWorld returns undefined for a raw x outside [0, 512)"},
	{"file": "src/engine/world/world.ts", "line": "throw new RangeError(`ensureChunk(${cx},${cz}) is outside the world`);", "count": 1, "why": "error text only, no key or lookup"},
	{"file": "src/game/apply-save.ts", "line": "throw new SaveCorrupt(`chunk ${String(rc.cx)},${String(rc.cz)} is outside the world`);", "count": 1, "why": "error text only, no key or lookup"},
	{"file": "src/game/apply-save.ts", "line": "if (rc.blocks.length !== len) throw new SaveCorrupt(`chunk ${rc.cx},${rc.cz} has ${rc.blocks.length} blocks, world height ${world.height} needs ${len}`);", "count": 1, "why": "error text only, no key or lookup"},
	{"file": "src/game/blast-shapes.ts", "line": "const key = (x: number, y: number, z: number) => `${world.canonX(x)},${y},${z}`;", "count": 1, "why": "A4: the key canonX-es x itself"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const seen = new Set<string>([`${sx},${sy},${sz}`]);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const k = `${nx},${ny},${nz}`;", "count": 3, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (drainedThisTick.has(`${nx},${y},${nz}`)) continue;  // don't refill what we just drained", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "reachable.add(`${s.x},${s.y},${s.z}`);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const rootK = `${cand.x},${cand.y},${cand.z}`;", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const kfc = `${fc.x},${fc.y},${fc.z}`;", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const k = `${cand.x},${cand.y},${cand.z}`;", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "for (const [, arr] of orphansByType) for (const o of arr) this.orphansThisTick.add(`${o.x},${o.y},${o.z}`);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "drainedThisTick.add(`${o.x},${o.y},${o.z}`);", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "const k = `${w.x},${w.y},${w.z}`;", "count": 1, "why": "A3: every neighbour x is canonX-ed at creation, so keys are canonical"},
	{"file": "src/game/liquid-scheduler.ts", "line": "touched.add(`${cx},${cz}`);", "count": 1, "why": "A3: touched-chunk key; cx is canonical (ex() wraps cx on a wrap world)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (lx === 0) touched.add(`${ex(cx - 1)},${cz}`);", "count": 1, "why": "A3: touched-chunk key; cx is canonical (ex() wraps cx on a wrap world)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "else if (lx === CHUNK_SIZE_X - 1) touched.add(`${ex(cx + 1)},${cz}`);", "count": 1, "why": "A3: touched-chunk key; cx is canonical (ex() wraps cx on a wrap world)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "if (lz === 0) touched.add(`${cx},${cz - 1}`);", "count": 1, "why": "A3: touched-chunk key; cx is canonical (ex() wraps cx on a wrap world)"},
	{"file": "src/game/liquid-scheduler.ts", "line": "else if (lz === CHUNK_SIZE_Z - 1) touched.add(`${cx},${cz + 1}`);", "count": 1, "why": "A3: touched-chunk key; cx is canonical (ex() wraps cx on a wrap world)"},
	{"file": "src/main.ts", "line": "const key = mi ? `${mi.x},${mi.y},${mi.z},${multi ? mi.face : ''}` : null;", "count": 1, "why": "mining key from loop.miningInfo(): a raycast hit, which A1 returns canonical"},
	{"file": "src/main.ts", "line": "const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)},${cam.yaw.toFixed(3)},${cam.pitch.toFixed(3)}`;", "count": 1, "why": "camera pose change key: display/cache only, no game coordinate leaves it"},
	{"file": "src/net/mp-sync.ts", "line": "? msg.ops.filter((op) => shouldApplyEcho(this.pending, `${op[0]},${op[1]},${op[2]}`, msg.cid!))", "count": 1, "why": "echo key of a server op: ops are canonical (ValidateOps 0 <= x < 512)"},
	{"file": "src/net/mp-sync.ts", "line": "const k = `${this.world.canonX(x)},${y},${z}`;", "count": 2, "why": "kingdoms deny bookkeeping (hasNewerWrite / clearPending): x is canonX-ed inside the key, matching record()"},
	{"file": "src/persistence/dual.ts", "line": "const key = (c: EncodedChunk) => `${c.cx},${c.cz}`;", "count": 1, "why": "chunk-identity key of a saved chunk: cx is canonical (save-guard refuses any other)"},
	{"file": "src/persistence/save-guard.ts", "line": "return `chunk ${String(c.cx)},${String(c.cz)} is outside the world`;", "count": 1, "why": "error text only, no key or lookup"},
	{"file": "src/persistence/save-guard.ts", "line": "if (c.blocks.length !== len) return `chunk ${c.cx},${c.cz} has length ${c.blocks.length}, needs ${len}`;", "count": 1, "why": "error text only, no key or lookup"},
];

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) sources(p, out);
		else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts') && !p.includes('test-utils') && !p.endsWith('test-loop.ts')) out.push(p);
	}
	return out;
}

/** file → (trimmed line → occurrences) for every non-comment line matching a pattern. */
function scan(): Map<string, Map<string, number>> {
	const found = new Map<string, Map<string, number>>();
	for (const file of sources('src')) {
		if (SKIP_DIRS.some((d) => file.startsWith(d))) continue;
		for (const text of readFileSync(file, 'utf8').split('\n')) {
			if (!PATTERNS.some((re) => re.test(text))) continue;
			if (/^\s*(\/\/|\*|\/\*)/.test(text)) continue; // comments
			const line = text.trim();
			let m = found.get(file);
			if (!m) found.set(file, (m = new Map()));
			m.set(line, (m.get(line) ?? 0) + 1);
		}
	}
	return found;
}

describe('raw-coordinate audit (planet spec §A2)', () => {
	it('every key / offset / chunk-index / distance site is wrapped or listed with its reason, and no row is stale', () => {
		const found = scan();
		if (process.env.AUDIT_PRINT) {
			for (const [file, m] of found) for (const [line, count] of m) console.log(JSON.stringify({ file, line, count, why: '' }) + ',');
		}
		const allowed = new Map(ALLOWED.map((a) => [`${a.file}\u0000${a.line}`, a]));
		const unlisted: string[] = [];
		for (const [file, m] of found) {
			for (const [line, count] of m) {
				const a = allowed.get(`${file}\u0000${line}`);
				if (!a) unlisted.push(`${file}: ${line}`);
				else if (count > a.count) unlisted.push(`${file}: ${line} (×${count}, listed ×${a.count})`);
			}
		}
		const stale = ALLOWED.filter((a) => (found.get(a.file)?.get(a.line) ?? 0) < a.count).map(
			(a) => `${a.file}: ${a.line} (listed ×${a.count}, found ×${found.get(a.file)?.get(a.line) ?? 0})`,
		);
		expect(ALLOWED.every((a) => a.why.trim().length > 0)).toBe(true);
		expect(unlisted).toEqual([]);
		expect(stale).toEqual([]);
	});
});
