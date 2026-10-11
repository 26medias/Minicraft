// C4a, plan row "restart.siege.test.ts" (spec C section 7.6 and spec B ruling B6): a restart and a reconnect are the same code. The socket of a world dies in the
// middle of a wave; the host builds a NEW pack from the stored records. The REAL siege rules run (over the runner rig of C2a, which gives the runner, the node host
// and a scripted server that keeps what the host stored). The new pack reads `active` (and `warn`, `won`) as `idle` with the FIRST countdown halved, and `armed`
// stays `armed`. The browsers have not answered yet: every roster player gets a baseline when his fresh state arrives.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { packByName } from '../../../src/mods/registry';
import { kingdomBox, TREASURE_ID } from '../../../src/net/kingdom-box';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import type { ModApi, ModInstance } from '../../../src/mods/types';
import { runnerRig } from './node-port.helpers';

vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const siege = packByName('siege');
const ONE = [{ uuid: 'w1', name: 'W', humans: 1 }];
const sec = async (n: number) => { await vi.advanceTimersByTimeAsync(n * 1000); };
const stopIt = async (h: { runner: { stop(): Promise<void> } }) => { const p = h.runner.stop(); await vi.advanceTimersByTimeAsync(500); await p; };
const codes = (frames: { ev: unknown[] }[]) => frames.flatMap((f) => (f.ev as unknown[][]).map((e) => e[0]));

/** Fast countdowns: 20 s everywhere, so a halved first countdown is 10 s. */
const FAST = { v: 1, director: { armedMs: [20_000, 20_000], idleMs: [20_000, 20_000], warnMs: 20_000, warnLateMs: 20_000, gateDistance: [20, 30] } };
const fresh = (state: string) => ({ v: 1, state, wave: 0, sessions: 0, flags: { won: 0, crafted: true, defenceToast: true, blastWarned: false } });
const SITES: Record<string, [number, number]> = { noah: [234, 270], ben: [284, 270] };

/** The real siege rules behind the rig's hook wrapper. */
function realRules() {
	let inst: ModInstance | undefined;
	return {
		init: (api: ModApi) => { inst = siege.rules!().init(api) as ModInstance; },
		onJoin: (_a: unknown, p: Parameters<NonNullable<ModInstance['onJoin']>>[0]) => inst?.onJoin?.(p),
		onLeave: (_a: unknown, p: Parameters<NonNullable<ModInstance['onLeave']>>[0], why?: string) => inst?.onLeave?.(p, (why ?? 'exit') as 'exit' | 'off'),
		tick: () => inst?.tick?.(0.1),
		onCraft: (_a: unknown, e: Parameters<NonNullable<ModInstance['onCraft']>>[0]) => inst?.onCraft?.(e),
		dispose: () => inst?.dispose?.(),
	};
}

function rig() {
	const h = runnerRig({
		worlds: ONE,
		// noah has research (his wave runs); ben has none (his director stays `armed`).
		players: [{ key: 'noah', on: true }, { key: 'ben', on: true }],
		rules: realRules() as never,
		tuning: FAST,
	});
	// What the server stored before the host came: the two directors, crafted (a director stays `off` until a defence is crafted).
	h.store.set('w1', { noah: { director: fresh('off') }, ben: { director: fresh('off') } });
	return h;
}
/** The stored director state of a player, as the scripted server holds it. */
const stored = (h: ReturnType<typeof rig>, key: string): string | undefined => ((h.store.get('w1')?.[key]?.['director'] ?? {}) as { state?: string }).state;

const GROUND = 20;
/**
 * After a (re)connect: flat ground round the two sites (built bare, as the windows would), the two kingdoms, and the players next to their treasures.
 * Done before the first window is built: a window skips the chunks that exist.
 */
function kingdoms(h: ReturnType<typeof rig>): void {
	const s = h.session('w1');
	for (const [sx, sz] of Object.values(SITES)) {
		for (let x = sx - 38; x <= sx + 53; x += 16) {
			for (let z = sz - 38; z <= sz + 53; z += 16) {
				const c = s.world.ensureChunkBare(Math.floor(x / 16), Math.floor(z / 16));
				c.blocks.fill(0);
				c.blocks.fill(BLOCK_BY_NAME['stone'].id, 256, GROUND * 256);
				c.blocks.fill(BLOCK_BY_NAME['bedrock'].id, 0, 256);
			}
		}
	}
	for (const [key, [x, z]] of Object.entries(SITES)) {
		s.world.getChunk(Math.floor(x / 16), Math.floor(z / 16))!.set(x % 16, GROUND, z % 16, TREASURE_ID);
		s.kingdoms.upsert({ owner: key, name: key, skin: '', x, y: GROUND, z, box: kingdomBox(x, GROUND, z, 256), created: 0 });
		const rec = s.players_.find((p) => p.key === key)!;
		h.humanMoves('w1', rec.serverId, x + 2.5, GROUND, z + 0.5);
	}
	s.emit('kingdom');
}

describe('restart with the real siege rules', () => {
	it('active reads as idle with the first countdown halved; armed stays armed; every roster player gets a baseline', async () => {
		const h = rig();
		h.runner.start();
		await sec(3);                                            // the poll lists the world; the host joins; both players have a state
		kingdoms(h);
		h.sendState('w1', 'noah', { on: true, fresh: true, research: ['siege_shooters'] });
		h.sendState('w1', 'ben', { on: true, fresh: true, research: [] });
		// noah: off -> armed -> ... -> active. ben has no research: armed for good.
		let t = 0;
		while (stored(h, 'noah') !== 'active' && t < 400) { await sec(1); t++; }
		expect(stored(h, 'noah'), `noah's wave did not become active in ${t} s`).toBe('active');
		expect(stored(h, 'ben')).toBe('armed');
		const mobsBefore = h.host('w1').drawn.liveMobCount();
		expect(mobsBefore, 'the wave had mobs when the socket died').toBeGreaterThan(0);

		// The socket dies in the middle of the wave.
		h.closeSession('w1', 1006);
		expect(h.disposed).toEqual(['w1']);
		await sec(4);                                            // the next poll: a new connection, a new pack
		expect(h.connects).toBe(2);
		kingdoms(h);                                              // the new session knows the kingdoms (the welcome of a real server)
		h.sendState('w1', 'noah', { on: true, fresh: true, research: ['siege_shooters'] });
		h.sendState('w1', 'ben', { on: true, fresh: true, research: [] });

		// The new pack read the stored records: noah's `active` is `idle`, ben's `armed` is still `armed`.
		await sec(1);
		expect(stored(h, 'noah')).toBe('idle');
		expect(stored(h, 'ben')).toBe('armed');
		expect(h.host('w1').drawn.liveMobCount(), 'no old mob came back').toBe(0);

		// The first countdown is HALVED: 20 s of idle becomes 10 s. The wave warns (state `warn`) after about 10 s, not 20.
		let waited = 0;
		while (stored(h, 'noah') === 'idle' && waited < 60) { await sec(1); waited++; }
		expect(stored(h, 'noah')).toMatch(/warn|active/);
		expect(waited, `the first idle after a restart lasts ${waited} s`).toBeGreaterThanOrEqual(8);
		expect(waited).toBeLessThanOrEqual(13);

		// Every roster player got a baseline: a frame to his server id that starts with `mc`, `fk`, `hc`.
		const frames = h.link('w1').frames.mods;
		for (const [key, sid] of [['noah', h.session('w1').players_.find((p) => p.key === 'noah')!.serverId], ['ben', h.session('w1').players_.find((p) => p.key === 'ben')!.serverId]] as const) {
			const mine = frames.filter((f) => f.to === sid);
			expect(mine.length, `${key} got frames`).toBeGreaterThan(0);
			// The baseline clears first (`mc`, one `fk` per crack key the new pack used, `hc`), then draws what is alive. The new pack has used no crack key yet.
			const first = codes([mine[0]]);
			expect(first[0], `${key}: the baseline starts by clearing the mobs`).toBe('mc');
			expect(first.slice(0, 3), `${key}: and the HUD`).toContain('hc');
			expect(first, `${key}: the old mobs do not come back`).not.toContain('ms');
		}
		await stopIt(h);
	});

	it('a reconnect in the first countdown (armed) keeps the wave number and counts one more session', async () => {
		const h = rig();
		h.runner.start();
		await sec(3);
		kingdoms(h);
		h.sendState('w1', 'ben', { on: true, fresh: true, research: [] });
		await sec(2);
		expect(stored(h, 'ben')).toBe('armed');
		const sessions0 = ((h.store.get('w1')!['ben']['director']) as { sessions: number }).sessions;
		h.closeSession('w1', 1001);
		await sec(4);
		kingdoms(h);
		h.sendState('w1', 'ben', { on: true, fresh: true, research: [] });
		await sec(2);
		const rec = h.store.get('w1')!['ben']['director'] as { state: string; wave: number; sessions: number };
		expect(rec.state).toBe('armed');
		expect(rec.wave).toBe(0);
		expect(rec.sessions).toBe(sessions0 + 1);
		await stopIt(h);
	});

	it('a tab that reloads in the middle of a wave (a fresh state of a roster player) gets a baseline with the live mobs; the other player gets none', async () => {
		const h = rig();
		h.runner.start();
		await sec(3);
		kingdoms(h);
		h.sendState('w1', 'noah', { on: true, fresh: true, research: ['siege_shooters'] });
		h.sendState('w1', 'ben', { on: true, fresh: true, research: [] });
		let t = 0;
		while (stored(h, 'noah') !== 'active' && t < 400) { await sec(1); t++; }
		expect(stored(h, 'noah')).toBe('active');
		await sec(3);
		const live = h.host('w1').drawn.liveMobCount();
		expect(live).toBeGreaterThan(0);
		const players = h.session('w1').players_;
		const sidOf = (key: string): number => players.find((p) => p.key === key)!.serverId;
		const frames = h.link('w1').frames.mods;
		const before = frames.length;
		h.sendState('w1', 'noah', { on: true, fresh: true, research: ['siege_shooters'] });
		const added = frames.slice(before);
		const toNoah = added.filter((f) => f.to === sidOf('noah'));
		expect(toNoah.length).toBeGreaterThan(0);
		const evs = (toNoah[0].ev as unknown[][]);
		expect(evs[0][0]).toBe('mc');
		expect(evs.filter((e) => e[0] === 'ms').length, 'the baseline draws every live mob').toBeGreaterThanOrEqual(live);
		expect(added.filter((f) => f.to === sidOf('ben')), 'ben, who did not reload, gets nothing').toEqual([]);
		await stopIt(h);
	});
});
