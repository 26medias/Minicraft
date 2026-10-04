// Dev tool: plans a town on the fake world and prints a top-down map (npx tsx test/town/preview.ts [x z]).
import { worldSpawn } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { KidMap, landCounts, plazaCols, searchTown, segmentCols, Terrain } from '../../src/town/plan.js';
import { styleForLand } from '../../src/town/styles.data.js';
import { FakeWorld, FAKE_GEN, FAKE_SEED } from '../fake-port.js';

const world = new FakeWorld();
const own = new Ownership(world, () => ({}));
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
const anchor = process.argv[2] ? { x: Number(process.argv[2]), z: Number(process.argv[3]) } : { x: sp.x + 40, z: sp.z };
let seed = 7;
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ter = new Terrain({ world, own, spawn: { x: sp.x, y: 0, z: sp.z }, kids: new KidMap(world, own, anchor, 150), avoid: [] });
const t0 = Date.now();
const r = await drive(searchTown(ter, { anchor, minR: 20, maxR: 90, step: 6, style: (c) => styleForLand(landCounts(world, c)), rng }), new Slicer());
console.log('ms', Date.now() - t0, 'tried', r!.tried, r!.counts);
const p = r!.plan;
if (p) {
	console.log(p.style, p.centre, 'buildings', p.buildings.map((b) => `${b.kind}@${b.floorY}`).join(' '), 'segs', p.segments.map((s) => s.len));
	const grid = new Map<string, string>();
	for (const c of plazaCols(p.centre)) grid.set(`${c.x},${c.z}`, '#');
	for (const s of p.segments) for (const c of segmentCols(s)) grid.set(`${c.x},${c.z}`, '=');
	const ch: Record<string, string> = { house: 'h', house_big: 'H', blacksmith: 'B', library: 'L', church: 'C', farm: 'f', stall: 's' };
	for (const b of p.buildings) for (let x = b.box.x0; x <= b.box.x1; x++) for (let z = b.box.z0; z <= b.box.z1; z++) grid.set(`${x},${z}`, ch[b.kind]);
	for (const l of p.lamps) grid.set(`${l.x},${l.z}`, '*');
	for (let z = p.box.z0 - 1; z <= p.box.z1 + 1; z++) {
		let line = '';
		for (let x = p.box.x0 - 1; x <= p.box.x1 + 1; x++) line += grid.get(`${x},${z}`) ?? '.';
		console.log(line);
	}
}
