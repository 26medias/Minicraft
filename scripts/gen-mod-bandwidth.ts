/**
 * Writes `src/net/testdata/mod-bandwidth.ndjson`, the wire traffic of the Treasure Siege bandwidth scene (spec C §12):
 *   npx tsx scripts/gen-mod-bandwidth.ts
 * One line per `mod` frame, in the order the host sends them: a tick's broadcast frame, then one frame per player.
 * `src/net/mod-bandwidth.test.ts` recomputes the file and compares it byte for byte, and checks the byte budget;
 * the Go bandwidth test (C1.7) replays the same file through the server. Deterministic: a fixed seed, no clock, no `Math.random`.
 * Importing this file writes nothing: the file is written only when it runs as the main script.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encodeFrames, round2, type ModEvent } from '../src/net/mod-wire';

/** The mod name on the wire. */
const MOD = 'siege';

export type SceneTick = { n: number; broadcast: ModEvent[]; perPlayer: Map<number, ModEvent[]> };
export type Scene = { ticks: SceneTick[]; ndjson(): string };

/** A small deterministic generator (mulberry32). */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function sceneOf(ticks: SceneTick[]): Scene {
	return {
		ticks,
		ndjson() {
			const lines: string[] = [];
			for (const t of ticks) {
				lines.push(...encodeFrames(MOD, t.n, t.broadcast));
				for (const id of [...t.perPlayer.keys()].sort((a, b) => a - b)) lines.push(...encodeFrames(MOD, t.n, t.perPlayer.get(id) ?? [], id));
			}
			return lines.length === 0 ? '' : lines.join('\n') + '\n';
		},
	};
}

const MOBS = 20;
const FROZEN_FROM = 14; // mobs 14..19 stand still after tick 20: a frozen mob sends no `mm`
const TICKS = 100; // 10 s at the 100 ms grid

/**
 * The active scene: 100 ticks, 20 mobs on a straight walk, 6 of them frozen after tick 20, 10 shots a second, an `mh`/`mr`/`sd` every 5
 * ticks, and a `hl`/`hb` pair to player 2 every 10 ticks (other rows to player 3, which one client does not receive).
 * A mob sends `mm` only when its rounded pose differs from the last pose sent: this is the rule `DrawnState` has in C2a.3,
 * written out here because `DrawnState` comes later. C2a.3 and C2a.4 test the production rule.
 */
export function buildScene(): Scene {
	const rand = rng(20261010);
	const mobs = Array.from({ length: MOBS }, (_, i) => ({
		id: i + 1,
		x: 120 + rand() * 40,
		y: 64,
		z: 200 + rand() * 40,
		yaw: round2(rand() * 6),
		vx: 0.15 + rand() * 0.2,
		vz: 0.1 + rand() * 0.2,
		sent: '',
	}));
	const ticks: SceneTick[] = [];
	for (let i = 0; i < TICKS; i++) {
		const broadcast: ModEvent[] = [];
		const perPlayer = new Map<number, ModEvent[]>();
		if (i === 0) for (const m of mobs) broadcast.push({ c: 'ms', id: m.id, model: 'zombie', x: m.x, y: m.y, z: m.z, yaw: m.yaw, tint: '#ff8a00' });
		for (let k = 0; k < mobs.length; k++) {
			const m = mobs[k];
			if (i > 0 && !(i > 20 && k >= FROZEN_FROM)) {
				m.x += m.vx;
				m.z += m.vz;
			}
			const pose = `${round2(m.x)},${round2(m.y)},${round2(m.z)},${m.yaw}`;
			if (i > 0 && pose !== m.sent) broadcast.push({ c: 'mm', id: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw });
			m.sent = pose;
		}
		// One shot a tick, from the tower at (140, 70, 220) to a walking mob.
		const target = mobs[i % FROZEN_FROM];
		broadcast.push({ c: 'fs', look: 'pebble', speed: 14, arc: 0.5, from: [140, 70, 220], to: [target.x, target.y + 1, target.z] });
		if (i % 5 === 4) {
			const m = mobs[(i / 5) | 0];
			broadcast.push({ c: 'mh', id: m.id }, { c: 'mr', id: m.id, how: 1 }, { c: 'sd', name: 'pop', at: [m.x, m.y, m.z], gain: 0.6 });
		}
		if (i % 10 === 0) {
			perPlayer.set(2, [
				{ c: 'hl', row: 'wave', text: `Wave 2: ${MOBS - ((i / 10) | 0)} left`, color: '#ffffff', big: false },
				{ c: 'hb', row: 'wave', fraction: 1 - i / TICKS, color: null },
			]);
			perPlayer.set(3, [
				{ c: 'hl', row: 'gates', text: 'Gate 1 is open', color: null, big: false },
				{ c: 'hb', row: 'gates', fraction: 0.5, color: '#ff2fd0' },
			]);
		}
		ticks.push({ n: i + 1, broadcast, perPlayer });
	}
	return sceneOf(ticks);
}

/**
 * The idle scene: a siege that waits. A `hl` countdown line to one player once a second (every 10th tick; `hl` is a per-player code)
 * and two static `mk` markers sent once at the start (in `broadcast`). A tick with no events sends nothing.
 */
export function buildIdleScene(): Scene {
	const ticks: SceneTick[] = [];
	for (let i = 0; i < TICKS; i++) {
		const broadcast: ModEvent[] = [];
		const perPlayer = new Map<number, ModEvent[]>();
		if (i === 0) {
			broadcast.push(
				{ c: 'mk', key: 'gate:noah:0', marker: { x: 140, z: 220, label: 'Gate', color: '#ff8a00' } },
				{ c: 'mk', key: 'gate:ben:0', marker: { x: 300, z: 90, label: 'Gate', color: '#3a5bff' } },
			);
		}
		if (i % 10 === 0) perPlayer.set(2, [{ c: 'hl', row: 'wave', text: `Next wave in ${60 - ((i / 10) | 0)} s`, color: '#ffffff', big: false }]);
		ticks.push({ n: i + 1, broadcast, perPlayer });
	}
	return sceneOf(ticks);
}

/** Where the fixture lives, relative to the repository root. */
export const FIXTURE_PATH = 'src/net/testdata/mod-bandwidth.ndjson';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const file = fileURLToPath(new URL('../' + FIXTURE_PATH, import.meta.url));
	writeFileSync(file, buildScene().ndjson());
	console.log(`wrote ${file}`);
}
