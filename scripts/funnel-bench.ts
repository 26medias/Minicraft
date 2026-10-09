/**
 * Micro-benchmark for the world write path (mod system plan gate 7, spec §7.3): 1e6 `World.setBlock` and 1e6
 * `World.setBlockFlow` calls with NO edit listener, in plain Node (no browser, no GPU). The event funnel (slice S5) must
 * cost nothing when no pack is on: the limit is baseline + 5 %. Take the baseline on the unmodified tree, keep the JSON
 * outside the repo, and compare after S5 and S6:
 *
 *   npx tsx scripts/funnel-bench.ts --json /tmp/funnel-baseline.json          write a result
 *   npx tsx scripts/funnel-bench.ts --baseline /tmp/funnel-baseline.json      compare; exit 1 over +5 %
 *
 * Each figure is the best of 7 timed runs (--runs, --calls change that; the gate does not) (nanoseconds per call), after a warm-up, so one noisy run does not decide.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { World } from '../src/engine/world/world';
import { BLOCK_BY_NAME } from '../src/data/blocks.data';

const arg = (name: string): string | null => {
	const i = process.argv.indexOf(name);
	return i >= 0 ? (process.argv[i + 1] ?? null) : null;
};
// --calls and --runs shrink the run for the script's own test; the gate always uses the defaults.
const CALLS = Number(arg('--calls') ?? 1_000_000);
const RUNS = Number(arg('--runs') ?? 7);
const LIMIT = 1.05;

const world = World.create(12345);
world.ensureChunk(0, 0);
const stone = BLOCK_BY_NAME['stone'].id, dirt = BLOCK_BY_NAME['dirt'].id;

function timeSetBlock(): number {
	const t0 = process.hrtime.bigint();
	for (let i = 0; i < CALLS; i++) world.setBlock(i & 15, 40 + ((i >> 4) & 15), (i >> 8) & 15, i & 1 ? stone : dirt);
	return Number(process.hrtime.bigint() - t0) / CALLS;
}
function timeSetBlockFlow(): number {
	const water = BLOCK_BY_NAME['water'].id;
	const t0 = process.hrtime.bigint();
	for (let i = 0; i < CALLS; i++) world.setBlockFlow(i & 15, 40 + ((i >> 4) & 15), (i >> 8) & 15, water, i & 7);
	return Number(process.hrtime.bigint() - t0) / CALLS;
}
const best = (f: () => number): number => { f(); return Math.min(...Array.from({ length: RUNS }, f)); };

const result = { calls: CALLS, runs: RUNS, setBlockNs: Number(best(timeSetBlock).toFixed(1)), setBlockFlowNs: Number(best(timeSetBlockFlow).toFixed(1)) };
console.log(JSON.stringify(result));

const out = arg('--json');
if (out) writeFileSync(out, JSON.stringify(result, null, '\t') + '\n');

const basePath = arg('--baseline');
if (basePath) {
	const base = JSON.parse(readFileSync(basePath, 'utf8')) as typeof result;
	let failed = false;
	for (const k of ['setBlockNs', 'setBlockFlowNs'] as const) {
		const ratio = result[k] / base[k];
		console.log(`${k}: ${result[k]} ns vs baseline ${base[k]} ns = ${(ratio * 100 - 100).toFixed(1)} %`);
		if (ratio > LIMIT) failed = true;
	}
	if (failed) { console.error(`funnel-bench: over the +${Math.round((LIMIT - 1) * 100)} % limit`); process.exit(1); }
}
