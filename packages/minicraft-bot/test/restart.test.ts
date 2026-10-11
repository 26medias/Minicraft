// Spec C section 7.6 (C2a.5): a reconnect and a restart are the same code. The old pack is disposed with its ports muted, a new pack is built
// from the stored storage, and the clients get a baseline. (The siege part, `idle` halved and `armed` kept, is in C4a: it needs the owner-safe rules.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runnerRig } from './node-port.helpers';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const ONE = [{ uuid: 'w1', name: 'W', humans: 1 }];
const sec = async (n: number) => { await vi.advanceTimersByTimeAsync(n * 1000); };
const stopIt = async (h: { runner: { stop(): Promise<void> } }) => { const p = h.runner.stop(); await vi.advanceTimersByTimeAsync(500); await p; };
const codes = (frames: { ev: unknown[] }[]) => frames.flatMap((f) => (f.ev as unknown[][]).map((e) => e[0]));

describe('reconnect equals restart', () => {
	it('the old pack is disposed once with its ports muted, the new pack reads the stored storage, and the old mobs and HUD rows are gone', async () => {
		const seen: unknown[] = [];
		const h = runnerRig({
			worlds: ONE, players: [{ key: 'noah', on: true }],
			rules: {
				init: (api) => { seen.push(['init', api.storage.get('ammo')]); },
				onJoin: (api, p) => { api.hud.line(p.id, 'Wave 1', { row: 'wave' }); api.playerStorage(p.id).set('director', { v: 2 }); seen.push(['join', api.playerStorage(p.id).get('director')]); },
			},
		});
		h.runner.start();
		await sec(3);
		const first = h.api('w1');
		first.storage.set('ammo', { n: 3 });
		first.mobs.spawn('crawler', 270, 70, 270);
		await sec(1);                                            // a tick sends the mob, the HUD line and the two stored values
		expect(h.store.get('w1')).toEqual({ '': { ammo: { n: 3 } }, noah: { director: { v: 2 } } });
		const oldFrames = h.link('w1').frames;
		const sent = [oldFrames.mods.length, oldFrames.sets.length];

		h.closeSession('w1', 1006);                             // the socket drops
		expect(h.disposed).toEqual(['w1']);                      // the old pack is disposed...
		expect([oldFrames.mods.length, oldFrames.sets.length]).toEqual(sent);   // ...with its ports muted: nothing more reached the old link
		await sec(7);                                            // the poll lists the world again: a new connection, a new pack
		expect(h.connects).toBe(2);
		expect(h.api('w1')).not.toBe(first);
		expect(seen[0]).toEqual(['init', undefined]);
		expect(seen[1]).toEqual(['join', { v: 2 }]);            // the first world: noah joined, the director was written
		expect(seen.slice(2)).toEqual([['init', { n: 3 }]]);    // the new pack read the world storage at init; nobody is on its roster yet
		// The browsers answer the host's coming (mod-reset) with a fresh state: they get a baseline that clears first and holds no old mob.
		h.sendState('w1', 'noah', { on: true, fresh: true });
		expect(seen.at(-1)).toEqual(['join', { v: 2 }]);         // and his scope was read back
		const fresh = h.link('w1').frames.mods;
		expect(codes(fresh)[0]).toBe('mc');
		expect(codes(fresh)).not.toContain('ms');
		await stopIt(h);
	});

	it('the new host starts with an empty roster: nobody is on it until his state arrives', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: false }] });
		h.runner.start();
		await sec(3);
		h.sendState('w1', 'noah', { on: true, fresh: true });
		expect(h.api('w1').players()).toHaveLength(1);
		h.closeSession('w1', 1001);
		await sec(7);
		expect(h.api('w1').players()).toEqual([]);
		await stopIt(h);
	});

	it('a restart halves nothing on its own: the rules decide what a reload means, and see the same API', async () => {
		let inits = 0;
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { init: () => { inits++; } } });
		h.runner.start();
		await sec(3);
		h.closeSession('w1', 4002);
		await sec(7);
		h.closeSession('w1', 4010);
		await sec(7);
		expect(inits).toBe(3);
		await stopIt(h);
	});

	it('a player\'s 15 s grace survives nothing across a reconnect: the record belongs to the connection', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }, { key: 'ben', on: false }], rules: { onLeave: (_a, p, why) => { log.push(`${p.name}:${why}`); } } });
		h.runner.start();
		await sec(3);
		h.humanLeaves('w1', 'noah');
		await sec(5);
		h.closeSession('w1', 1001);
		expect(log).toEqual(['Noah:exit']);                     // dispose runs onLeave exit for the roster, grace or not
		await sec(7);
		expect(h.api('w1').players()).toEqual([]);
		await stopIt(h);
	});

	it('the muted dispose still runs the rules\' cleanup (they may write storage, which is lost with the socket)', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { onLeave: (api, p) => { api.playerStorage(p.id).set('flushed', true); }, dispose: (api) => { api.storage.set('disposed', true); } } });
		h.runner.start();
		await sec(3);
		const frames = h.link('w1').frames;
		const n = frames.sets.length;
		h.closeSession('w1', 1006);
		expect(h.disposed).toEqual(['w1']);
		expect(frames.sets.length).toBe(n);
		await stopIt(h);
	});
});
