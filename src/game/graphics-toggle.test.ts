// Graphics settings through the loop: grass tufts off and on again re-mesh every mounted chunk, on the
// worker path and on the synchronous one, and a reply meshed before the switch never mounts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeLoop } from './test-loop';
import { ChunkJobs } from '../engine/world/chunk-jobs';
import { inlineWorkerFactory, manualWorkerFactory } from '../engine/world/chunk-jobs.test-utils';
import { buildUvTable, uvFromTable, type AtlasJson } from '../engine/render/uv-table';
import { spawnV3 } from '../engine/world/v3/spawn';
import { chunkIndex } from '../engine/world/coords';
import type { ChunkMesh } from '../engine/world/mesher';

const table = buildUvTable(JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson);
const flush = () => new Promise((r) => setTimeout(r, 0));
type Harness = ReturnType<typeof makeLoop>;

/** Tuft tip vertices (normal.y = 2) in one mesh. */
function tips(m: ChunkMesh): number {
	let n = 0;
	for (let v = 1; v < m.normals.length; v += 3) if (m.normals[v] === 2) n++;
	return n;
}
const allTips = (h: Harness) => [...h.meshes().values()].reduce((n, r) => n + tips(r.opaque), 0);
const idle = (h: Harness) => h.loop.stats.streamQueue === 0 && h.loop.stats.bulkQueue === 0 && h.loop.stats.workerInFlight === 0;

async function drain(h: Harness, maxTicks = 800) {
	for (let k = 0; k < maxTicks; k++) {
		h.tick(1 / 60);
		await flush();
		if (k > 5 && idle(h)) return;
	}
	throw new Error(`did not drain in ${maxTicks} ticks`);
}

function atSpawn(h: Harness) {
	const s = spawnV3(3);
	h.player.position = [s.x + 0.5, s.h + 2, s.z + 0.5];
	return { pcx: Math.floor(s.x / 16), pcz: Math.floor(s.z / 16) };
}

describe('graphics: grass tufts on and off (live)', () => {
	for (const path of ['worker', 'sync'] as const) {
		it(`${path}: off removes every tuft, on brings the same meshes back`, { timeout: 90_000 }, async () => {
			const uvFor = uvFromTable(table);
			const h = makeLoop({ seed: 3, uvFor, jobs: path === 'worker' ? new ChunkJobs(inlineWorkerFactory(), table, 2) : null });
			atSpawn(h);
			await drain(h);
			const before = new Map([...h.meshes()].map(([i, r]) => [i, Array.from(r.opaque.positions)]));
			expect(allTips(h)).toBeGreaterThan(0);

			h.loop.setGraphics({ tufts: false, embers: true });
			await drain(h);
			expect(allTips(h)).toBe(0);

			h.loop.setGraphics({ tufts: true, embers: true });
			await drain(h);
			for (const [i, r] of h.meshes()) if (before.has(i)) expect(Array.from(r.opaque.positions)).toEqual(before.get(i));
		});
	}

	it('a reply meshed with tufts before the switch is dropped, not mounted (mutant: no staleBelow → tufts stay)', { timeout: 90_000 }, () => {
		const mw = manualWorkerFactory();
		const h = makeLoop({ seed: 3, uvFor: uvFromTable(table), jobs: new ChunkJobs(mw.factory, table, 2) });
		const { pcx, pcz } = atSpawn(h);
		const drainManual = () => {
			for (let k = 0; k < 800; k++) {
				h.tick(1 / 60);
				mw.deliver();
				if (k > 5 && idle(h)) return;
			}
			throw new Error('did not drain');
		};
		drainManual();
		const b = chunkIndex(pcx, pcz);
		expect(tips(h.meshes().get(b)!.opaque)).toBeGreaterThan(0);
		h.loop.markChunkDirty(pcx, pcz);
		h.tick(1 / 60); // posts B, meshed (on delivery) with tufts
		expect(mw.queued()).toBe(1);
		h.loop.setGraphics({ tufts: false, embers: true });
		drainManual();
		expect(tips(h.meshes().get(b)!.opaque)).toBe(0);
	});
});
