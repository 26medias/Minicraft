// Run with tsx at the repo root. Left out of the site type-check (tsconfig.json exclude): it imports the bots, whose code bots/tsconfig.json checks.
// Dev tool: plans a town on the fake world, applies every edit the bot would make, and renders an isometric PNG.
// npx tsx scripts/town-render.ts <out.png> [x z] [style]
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { worldSpawn } from '../packages/minicraft-bot/src/index.js';
import { Ownership } from '../bots/src/brain2/ownership.js';
import { drive, Slicer } from '../bots/src/shared/slice.js';
import { blueprintOf as anyBlueprint } from '../bots/src/build/library/registry.js';
import { BLAST_LIMITS, cityElements, searchCity, segmentPaving } from '../bots/src/build/planners/city.js';
import { searchTown, segmentCols, townElements } from '../bots/src/build/planners/village.js';
import { avenueOps, buildingOps, lampOps, pavingOps, type Op } from '../bots/src/build/engine/ops.js';
import { KidMap, landCounts, Terrain } from '../bots/src/build/engine/terrain.js';
import { CITY_STYLES, STYLES, styleForLand, type CityStyle } from '../bots/src/build/library/styles.data.js';
import { FakeWorld, FAKE_GEN, FAKE_SEED, id } from '../bots/test/fake-port.js';

const out = process.argv[2] ?? 'town.png';
const world = new FakeWorld();
const owned: Record<string, number> = {};
const own = new Ownership(world, () => owned);
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
const anchor = process.argv[3] ? { x: Number(process.argv[3]), z: Number(process.argv[4]) } : { x: sp.x + 40, z: sp.z };
const city = process.env.CITY === '1';
const forced = process.argv[5] ? [...STYLES, ...CITY_STYLES].find((s) => s.name === process.argv[5]) : undefined;
let seed = 7;
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ter = new Terrain({ world, own, spawn: { x: sp.x, y: 0, z: sp.z }, kids: new KidMap(world, own, anchor, 150), avoid: [] });
const r = await drive(city
	? searchCity(ter, { anchor, minR: 20, maxR: 150, step: 10, style: (forced ?? CITY_STYLES[0]) as CityStyle, rng, blasting: true })
	: searchTown(ter, { anchor, minR: 20, maxR: 90, step: 6, style: (c) => forced ?? styleForLand(landCounts(world, c)), rng }), new Slicer());
const plan = r!.plan;
if (!plan) {
	console.log('no plan', r!.counts);
	process.exit(1);
}
const style = [...STYLES, ...CITY_STYLES].find((s) => s.name === plan.style)!;
let edits = 0, skipped = 0;
for (const e of city ? cityElements(plan) : townElements(plan, 99)) {
	let ops: Op[];
	if (e.kind === 'plaza') ops = pavingOps(world, own, e.cols!, style.plaza);
	else if (e.kind === 'street' && plan.grid) ops = avenueOps(world, own, segmentPaving(e.segment!, plan.grid, style as CityStyle), plan.plazaY, style.foundation);
	else if (e.kind === 'street') ops = pavingOps(world, own, segmentCols(e.segment!), style.road);
	else if (e.kind === 'lamps') ops = e.cols!.flatMap((c) => lampOps(world, c, style.post, style.light));
	else ops = buildingOps(world, own, anyBlueprint(e.building!.kind, style, e.building!.seed), e.building!, style.foundation, plan.grid ? BLAST_LIMITS.maxFill : undefined);
	for (const op of ops) {
		const cur = world.getBlock(op.x, op.y, op.z);
		if (op.b === null ? cur === 0 || own.classify(op.x, op.y, op.z) !== 'natural' : cur !== 0) {
			skipped++;
			continue;
		}
		const v = op.b === null ? 0 : id(op.b);
		world.set(op.x, op.y, op.z, v);
		owned[`${op.x},${op.y},${op.z}`] = v;
		edits++;
	}
}
console.log(plan.style, 'buildings', plan.buildings.map((b) => b.kind).join(','), 'edits', edits, 'skipped', skipped);

// ---- isometric render ----
const texDir = join(import.meta.dirname, '../src/assets/blocks');
const colours = new Map<string, [number, number, number]>();
async function colour(name: string, face: 'top' | 'side'): Promise<[number, number, number]> {
	const k = `${name}:${face}`;
	const hit = colours.get(k);
	if (hit) return hit;
	const alias: Record<string, string> = { snow_block: 'snow', water: 'water_still', lava: 'lava_still', lamp: 'redstone_lamp_on' };
	const nm = alias[name] && existsSync(join(texDir, `${alias[name]}.png`)) ? alias[name] : name;
	if (nm !== name) return colour(nm, face);
	const files = face === 'top' ? [`${name}_top.png`, `${name}.png`, `${name}_side.png`] : [`${name}_side.png`, `${name}.png`, `${name}_top.png`];
	let c: [number, number, number] = [200, 0, 200];
	for (const f of files) {
		const p = join(texDir, f);
		if (!existsSync(p)) continue;
		const { data, info } = await sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		let rr = 0, gg = 0, bb = 0, n = 0;
		for (let i = 0; i < info.width * info.height; i++) {
			if (data[i * 4 + 3] < 40) continue;
			rr += data[i * 4]; gg += data[i * 4 + 1]; bb += data[i * 4 + 2]; n++;
		}
		if (n) c = [rr / n, gg / n, bb / n];
		else c = [150, 200, 230];
		break;
	}
	if (name === 'grass_block' && face === 'top') c = [106, 160, 70];
	if (name.endsWith('_leaves') || name === 'flowering_azalea_leaves') c = [c[0] * 0.5, c[1] * 0.9 + 20, c[2] * 0.4];
	colours.set(k, c);
	return c;
}
const m = 8;
const bx0 = plan.box.x0 - m, bx1 = plan.box.x1 + m, bz0 = plan.box.z0 - m, bz1 = plan.box.z1 + m;
const yMin = plan.plazaY - 8, yMax = plan.plazaY + (city ? 105 : 26);
const A = 8, H = 9;
const W = (bx1 - bx0 + bz1 - bz0 + 4) * A, Ht = Math.ceil((bx1 - bx0 + bz1 - bz0 + 4) * A / 2 + (yMax - yMin + 4) * H);
const img = Buffer.alloc(W * Ht * 3, 255);
for (let i = 0; i < W * Ht; i++) {
	img[i * 3] = 170; img[i * 3 + 1] = 200; img[i * 3 + 2] = 240;
}
const sx = (x: number, z: number) => (x - bx0 - (z - bz0)) * A + (bz1 - bz0 + 2) * A;
const sy = (x: number, y: number, z: number) => (x - bx0 + z - bz0) * A / 2 - (y - yMax) * H + 2 * H;
function quad(o: [number, number], e1: [number, number], e2: [number, number], c: [number, number, number]): void {
	const steps = 2 * Math.max(A, H) + 2;
	for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) {
		const px = Math.round(o[0] + (e1[0] * i) / steps + (e2[0] * j) / steps);
		const py = Math.round(o[1] + (e1[1] * i) / steps + (e2[1] * j) / steps);
		if (px < 0 || py < 0 || px >= W || py >= Ht) continue;
		const q = (py * W + px) * 3;
		img[q] = c[0]; img[q + 1] = c[1]; img[q + 2] = c[2];
	}
}
const shade = (c: [number, number, number], f: number): [number, number, number] => [c[0] * f, c[1] * f, c[2] * f];
const solid = (x: number, y: number, z: number) => world.getBlock(x, y, z) !== 0;
for (let s = 0; s <= bx1 - bx0 + bz1 - bz0; s++) {
	for (let x = bx0; x <= bx1; x++) {
		const z = bz0 + s - (x - bx0);
		if (z < bz0 || z > bz1) continue;
		for (let y = yMin; y <= yMax; y++) {
			const v = world.getBlock(x, y, z);
			if (v === 0) continue;
			const name = world.blockName(v) ?? 'stone';
			const X = sx(x, z), Y = sy(x, y, z);
			if (!solid(x, y + 1, z) || y === yMax) quad([X, Y], [A, -A / 2], [-A, -A / 2], await colour(name, 'top'));
			if (!solid(x, y, z + 1) || z === bz1) quad([X - A, Y - A / 2], [A, A / 2], [0, H], shade(await colour(name, 'side'), 0.8));
			if (!solid(x + 1, y, z) || x === bx1) quad([X, Y], [A, -A / 2], [0, H], shade(await colour(name, 'side'), 0.62));
		}
	}
}
await sharp(img, { raw: { width: W, height: Ht, channels: 3 } }).png().toFile(out);
console.log('wrote', out, W, Ht);
