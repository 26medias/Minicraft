// Fix pass B, item A (spec C section 8, protocol.md section 12): a defence crafted while the siege host is not connected must still arm the siege.
// `mod-up craft` is one frame and the server drops it when no host is connected, and the runner drops a craft of a player who is not on the roster.
// So a block craft of a pack recipe leaves a CRAFT MARK in the player's research list (the real `MpModLink` asks main.ts for it), the list travels in
// every `mod-up state`, and the real siege director reads it with `hasResearch`. This test runs the whole path without a browser: the real link on the
// page side (its `send` is dropped while the host is "down"), the runner rig with the real siege rules on the host side.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { packByName } from '../../../src/mods/registry';
import { kingdomBox, TREASURE_ID } from '../../../src/net/kingdom-box';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { createPortRecorder } from '../../../src/mods/port-recorder';
import { MpModLink } from '../../../src/mods/mp-link';
import type { ModDrawing } from '../../../src/mods/mod-drawing';
import type { ModApi, ModInstance } from '../../../src/mods/types';
import { firstDefenceText } from '../../../mods/siege/rules/director';
import { runnerRig } from './node-port.helpers';

vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const siege = packByName('siege');
const ONE = [{ uuid: 'w1', name: 'W', humans: 2 }];
const sec = async (n: number) => { await vi.advanceTimersByTimeAsync(n * 1000); };
const stopIt = async (h: { runner: { stop(): Promise<void> } }) => { const p = h.runner.stop(); await vi.advanceTimersByTimeAsync(500); await p; };
const SITES: Record<string, [number, number]> = { noah: [234, 270], ben: [284, 270] };
const GROUND = 20;

/** The real siege rules behind the rig's hook wrapper (as restart.siege.test.ts). */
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
	// Both humans are in the world; neither has sent a state yet (their pages have not reported).
	return runnerRig({ worlds: ONE, players: [{ key: 'noah' }, { key: 'ben' }], rules: realRules() as never });
}
type Rig = ReturnType<typeof rig>;
const stored = (h: Rig, key: string): { state?: string; flags?: { crafted?: boolean; defenceToast?: boolean }; sessions?: number } =>
	(h.store.get('w1')?.[key]?.['director'] ?? {}) as { state?: string; flags?: { crafted?: boolean; defenceToast?: boolean }; sessions?: number };

/** Flat ground round the two sites, the two kingdoms with the treasure cell down, and each player next to his treasure (as restart.siege.test.ts). */
function kingdoms(h: Rig): void {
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
		h.humanMoves('w1', s.players_.find((p) => p.key === key)!.serverId, x + 2.5, GROUND, z + 0.5);
	}
	s.emit('kingdom');
}

/**
 * One player's page: the real `MpModLink`. While `hostUp` is false its `mod-up` frames go nowhere (the server drops them). `crafts` is the number of
 * `mod-up craft` frames that reached the host. `research` is the player's research list; `markCrafted` is what main.ts does.
 */
function page(h: Rig, key: string, research: string[]) {
	const list = new Set(research);
	let hostUp = false;
	const out = { craftsDelivered: 0, statesDelivered: 0 };
	const rec = createPortRecorder({ packs: [siege], boxCap: 260 });
	const drawing = { ports: rec.ports, prepare: () => undefined } as unknown as ModDrawing;
	const link = new MpModLink({
		welcome: { you: 1, mods: ['siege'], hosts: [] }, packs: [siege], drawing,
		send: (msg: object) => {
			const m = msg as { kind: string; data: { recipe: string; on: boolean; away: boolean; research: string[]; fresh: boolean } };
			if (!hostUp) return true;
			if (m.kind === 'state') { out.statesDelivered++; h.sendState('w1', key, m.data); }
			else { out.craftsDelivered++; h.sendCraft('w1', key, m.data.recipe); }
			return true;
		},
		hud: { setLine: () => undefined, setBar: () => undefined, clearMod: () => undefined },
		toast: () => undefined, give: () => true, regrantTreasure: () => undefined, onPackOff: () => undefined,
		research: () => [...list],
		markCrafted: (recipe) => { list.add(recipe); },
		nowMs: () => Date.now(),
	});
	link.setSwitch(true);
	return {
		link, list, out,
		/** The host's connection to the world opened: the server sends `mod-reset`, the page answers with a fresh state (main.ts `onReset`). */
		hostComesUp: () => { hostUp = true; link.onReset(); },
		hostGoesDown: () => { hostUp = false; },
	};
}

/** Runs until the runner has made `n` connections in all (a closed world is joined again at a later poll). */
async function untilConnects(h: Rig, n: number, max = 30): Promise<void> {
	for (let t = 0; h.connects < n && t < max; t++) await sec(1);
	expect(h.connects).toBe(n);
}

/** Runs until the stored director of `key` is in `want`, up to `max` seconds. */
async function until(h: Rig, key: string, want: string, max: number): Promise<number> {
	let t = 0;
	while (stored(h, key).state !== want && t < max) { await sec(1); t++; }
	return t;
}

describe('a defence crafted while the siege host is down (fix pass B, A)', () => {
	it('craft with the host down, then the host starts: the director arms; a player who never crafted stays off', async () => {
		const h = rig();
		const noah = page(h, 'noah', ['siege_shooters']);
		const ben = page(h, 'ben', ['siege_shooters']);                  // researched, never crafted
		noah.link.sendCraft('siege_berry_turret', 'block');             // the host is down: this frame is lost
		expect(noah.out.craftsDelivered).toBe(0);
		expect([...noah.list]).toEqual(['siege_shooters', 'siege_berry_turret']);   // ... but the page kept the fact where the extras save it
		expect([...ben.list]).toEqual(['siege_shooters']);

		h.runner.start();
		await sec(3);                                                     // the poll lists the world; the host joins
		kingdoms(h);
		noah.hostComesUp();
		ben.hostComesUp();
		expect(noah.out.craftsDelivered, 'the one-shot craft frame is NOT sent again: the state carries the fact').toBe(0);
		const t = await until(h, 'noah', 'armed', 30);
		expect(stored(h, 'noah').state, `noah armed in ${t} s`).toBe('armed');
		expect(stored(h, 'noah').flags).toMatchObject({ crafted: true, defenceToast: true });
		// the first-defence toast reaches noah, naming the block he made
		const sid = h.session('w1').players_.find((p) => p.key === 'noah')!.serverId;
		const toNoah = JSON.stringify(h.link('w1').frames.mods.filter((f) => f.to === sid).map((f) => f.ev));
		expect(toNoah).toContain(firstDefenceText('Berry Turret'));
		// ben has the treasure down and the research, and nothing else: no arming, no flag, no toast
		await sec(10);
		expect(stored(h, 'ben').state).toBe('off');
		expect(stored(h, 'ben').flags?.crafted).toBe(false);
		const benSid = h.session('w1').players_.find((p) => p.key === 'ben')!.serverId;
		expect(JSON.stringify(h.link('w1').frames.mods.filter((f) => f.to === benSid).map((f) => f.ev))).not.toContain('Waves are coming');
		await stopIt(h);
	});

	it('a craft while the host is up and the player is on the roster still arms at once (the event path), with no second toast from the mark', async () => {
		const h = rig();
		const noah = page(h, 'noah', ['siege_shooters']);
		h.runner.start();
		await sec(3);
		kingdoms(h);
		noah.hostComesUp();                                               // on the roster, nothing crafted yet
		await sec(5);
		expect(stored(h, 'noah').state).toBe('off');
		noah.link.sendCraft('siege_pebble_shooter', 'block');
		expect(noah.out.craftsDelivered).toBe(1);
		await until(h, 'noah', 'armed', 30);
		expect(stored(h, 'noah').state).toBe('armed');
		const sid = h.session('w1').players_.find((p) => p.key === 'noah')!.serverId;
		const toasts = h.link('w1').frames.mods.filter((f) => f.to === sid).flatMap((f) => f.ev as unknown[][]).filter((e) => e[0] === 'to' && String(e[1]).startsWith('Waves are coming'));
		expect(toasts, 'one first-defence toast').toHaveLength(1);
		await stopIt(h);
	});

	it('the host restarts after the siege armed: the player is armed again, from the saved record and from the mark', async () => {
		const h = rig();
		const noah = page(h, 'noah', ['siege_shooters']);
		noah.link.sendCraft('siege_berry_turret', 'block');             // host down
		h.runner.start();
		await sec(3);
		kingdoms(h);
		noah.hostComesUp();
		await until(h, 'noah', 'armed', 30);
		expect(stored(h, 'noah').state).toBe('armed');
		const sessions0 = stored(h, 'noah').sessions as number;

		h.closeSession('w1', 1006);                                       // the host process dies / the socket drops
		noah.hostGoesDown();
		await untilConnects(h, 2);                                        // the next poll: a new connection, a new pack, the stored record
		kingdoms(h);
		noah.hostComesUp();
		await sec(2);
		expect(stored(h, 'noah').state).toBe('armed');
		expect(stored(h, 'noah').sessions).toBe((sessions0 as number) + 1);
		expect(stored(h, 'noah').flags).toMatchObject({ crafted: true });

		// A host with NO saved record (a new database) but the same page: the mark alone arms.
		h.closeSession('w1', 1006);
		h.store.set('w1', {});
		noah.hostGoesDown();
		await untilConnects(h, 3);
		kingdoms(h);
		noah.hostComesUp();
		await until(h, 'noah', 'armed', 30);
		expect(stored(h, 'noah').state).toBe('armed');
		expect(stored(h, 'noah').flags).toMatchObject({ crafted: true });
		await stopIt(h);
	});

	it('a defence recipe id and the research ids of the pack fit in the 16 ids the state carries', () => {
		const defences = siege.recipes.filter((r) => r.output.kind === 'block').map((r) => r.id);
		expect(defences.length + siege.research.length).toBeLessThanOrEqual(16);
		for (const id of [...defences, ...siege.research.map((r) => r.id)]) expect(id.length).toBeLessThanOrEqual(32);
	});
});
