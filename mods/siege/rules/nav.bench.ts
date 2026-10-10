/**
 * The navigator bench (spec B section 7, the engine review's table). Not part of the suite; run it by hand:
 *
 *   npx tsx mods/siege/rules/nav.bench.ts [seed] [pairs]
 *
 * It generates a 14 x 14 chunk set of the v3 planet world (the game's own generator, ~27 ms a chunk), picks gate-to-treasure
 * pairs 35 to 50 blocks apart on the surface, and runs the walker (body 2) and the climber with margin 24 and a budget of
 * 800 expansions a step. It prints the numbers the review measured: how many pairs were reached, expansions and
 * milliseconds (median and p95), expansions per millisecond, and the steps needed at budget 800.
 * The navigator itself has no clock; only this script times it.
 */
import type { Cell } from '../../../src/mods/types';
import { Navigator, type MoveKind } from './nav';

const seed = Number(process.argv[2] ?? 1);
const wanted = Number(process.argv[3] ?? 60);
const BUDGET = 800;

// A dynamic import: mods/**/*.ts (but tests) may import only the rules-safe modules (mods/_test/pack.test.ts scans static imports), and this
// script is not rules code: it needs the fake host to hold a generated world.
const { createFakeHost } = await import('../../../src/mods/host-fake');
const fake = createFakeHost({ packs: [], wraps: true, seed });
const t0 = performance.now();
for (let cx = 9; cx <= 22; cx++) for (let cz = 9; cz <= 22; cz++) fake.world.ensureChunk(cx, cz);
console.log(`seed ${seed}: generated ${fake.world.chunkCount} chunks in ${(performance.now() - t0).toFixed(0)} ms`);
const reader = fake.reader();

function ground(x: number, z: number): Cell | null {
	for (let y = fake.world.height - 3; y > 2; y--) {
		const b = reader.block(x, y, z);
		if (b < 0) return null;
		const info = reader.blockInfo(b);
		if (info.liquid !== 'none') return null;
		if (!info.solid) continue;
		if (/leaves/.test(info.name)) return null;
		const free = (dy: number) => { const i = reader.blockInfo(reader.block(x, y + dy, z)); return !i.solid && i.liquid === 'none'; };
		return free(1) && free(2) ? { x, y: y + 1, z } : null;
	}
	return null;
}

let s = 987654321;
const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
const pairs: [Cell, Cell][] = [];
for (let tries = 0; pairs.length < wanted && tries < 100000; tries++) {
	const a = ground(215 + Math.floor(rnd() * 82), 215 + Math.floor(rnd() * 82));
	const ang = rnd() * Math.PI * 2, d = 35 + rnd() * 15;
	const b = a === null ? null : ground(Math.round(a.x + Math.cos(ang) * d), Math.round(a.z + Math.sin(ang) * d));
	if (a !== null && b !== null) pairs.push([a, b]);
}
const dys = pairs.map(([a, b]) => Math.abs(a.y - b.y)).sort((x, y) => x - y);
console.log(`${pairs.length} pairs 35-50 blocks apart; |dy| median ${dys[dys.length >> 1]}, max ${dys[dys.length - 1]}`);

const q = (v: number[], p: number) => { const a = [...v].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };

function run(kind: MoveKind, body: 1 | 2): void {
	const nav = new Navigator(reader);
	const exps: number[] = [], ms: number[] = [], steps: number[] = [];
	let reached = 0, unreachable = 0, capped = 0, spent = 0, time = 0;
	pairs.forEach(([a, b], i) => {
		const key = `p${i}`;
		nav.request(key, kind, a, (c) => c.x === b.x && c.y === b.y && c.z === b.z, b, body);
		const t = performance.now();
		let n = 0;
		while (nav.result(key) === undefined) { nav.step(BUDGET); n++; }
		const dt = performance.now() - t;
		const r = nav.result(key)!;
		nav.invalidate(key);
		if (r.reached) reached++; else if (r.unreachable) unreachable++; else capped++;
		exps.push(r.expansions); ms.push(dt); steps.push(n);
		spent += r.expansions; time += dt;
	});
	console.log(`${kind.padEnd(7)} body ${body}: reached ${reached}/${pairs.length} (unreachable ${unreachable}, capped ${capped}); `
		+ `expansions median ${q(exps, 0.5)} p95 ${q(exps, 0.95)} max ${Math.max(...exps)}; ms median ${q(ms, 0.5).toFixed(2)} p95 ${q(ms, 0.95).toFixed(2)}; `
		+ `${(spent / time).toFixed(0)} expansions/ms; steps at ${BUDGET}: median ${q(steps, 0.5)} p95 ${q(steps, 0.95)} max ${Math.max(...steps)}`);
}

run('walker', 2);
run('walker', 1);
run('climber', 2);
