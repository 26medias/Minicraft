// Mod system S6.2 (spec §7.4): the pack lifecycle with more than one pack, the tick clock and the slow-tick warning.
// Run on the fake host (manual clock). The single-pack API cases are in the shared suite.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createFakeHost, type FakeHost } from './host-fake';
import { ACTIVE_PACKS } from './registry';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { ModApi, ModInstance, PackDef } from './types';

afterEach(() => vi.restoreAllMocks());
const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;
const SHOOTER = BLOCK_BY_NAME['probe_shooter'].id, MINE = BLOCK_BY_NAME['probe_mine'].id;

type Seen = { api?: ModApi; tracked: string[]; edits: number; ticks: number };
/** A pack named `name` with the probe rows, tracking `rows`, whose hooks write into `seen`. */
function spy(name: string, rows: string[], hooks: Partial<ModInstance> = {}): { pack: PackDef; seen: Seen } {
	const seen: Seen = { tracked: [], edits: 0, ticks: 0 };
	const pack: PackDef = {
		...probe, name, label: name.toUpperCase(), trackedBlocks: rows,
		rules: () => ({
			init: (api) => {
				seen.api = api;
				return {
					onTracked: (e) => { seen.tracked.push(`${e.added ? '+' : '-'}${e.id}`); },
					onBlockEdit: () => { seen.edits++; },
					tick: () => { seen.ticks++; },
					...hooks,
				};
			},
		}),
	};
	return { pack, seen };
}

function two(): { fake: FakeHost; a: Seen; b: Seen } {
	const A = spy('alpha', ['probe_shooter']), B = spy('beta', ['probe_mine']);
	const fake = createFakeHost({ packs: [A.pack, B.pack], active: ['alpha', 'beta'] });
	fake.loadFlat(16, 16);
	return { fake, a: A.seen, b: B.seen };
}

describe('two packs on', () => {
	it('every block edit reaches both; a tracked add or remove reaches only the pack that tracks that row', () => {
		const { fake, a, b } = two();
		fake.edit(264, 22, 264, SHOOTER, 'place');
		fake.edit(266, 22, 264, MINE, 'place');
		fake.step(0.1);
		expect([a.edits, b.edits]).toEqual([2, 2]);
		expect(a.tracked).toEqual([`+${SHOOTER}`]);
		expect(b.tracked).toEqual([`+${MINE}`]);
		expect([...a.api!.tracked()].map((c) => c.id)).toEqual([SHOOTER]);
		expect([...b.api!.tracked()].map((c) => c.id)).toEqual([MINE]);
	});

	it('both tick, in the order they were switched on, and each has its own HUD line, storage and merge key', () => {
		const { fake, a, b } = two();
		const order: string[] = [];
		const A = spy('alpha', [], { tick: () => { order.push('alpha'); } }), B = spy('beta', [], { tick: () => { order.push('beta'); } });
		const f2 = createFakeHost({ packs: [A.pack, B.pack], active: ['alpha', 'beta'] });
		f2.step(0.1);
		expect(order).toEqual(['alpha', 'beta']);
		a.api!.hud.line(0, 'A line'); b.api!.hud.line(0, 'B line');
		expect([fake.out.lines.get('alpha'), fake.out.lines.get('beta')]).toEqual(['A line', 'B line']);
		a.api!.storage.set('k', 1);
		expect(b.api!.storage.get('k')).toBeUndefined();
		expect(fake.mods.get()!.storage).toEqual({ alpha: { k: 1 } });
		a.api!.toast(0, '+1', { merge: 'x' }); b.api!.toast(0, '+1', { merge: 'x' });
		expect(fake.out.toasts.map((t) => t.merge)).toEqual(['alpha:x', 'beta:x']);
	});

	it('switching one off keeps the other running with its rows; the tracked set follows the packs that are on', () => {
		const { fake, a, b } = two();
		fake.edit(264, 22, 264, SHOOTER, 'place');
		fake.edit(266, 22, 264, MINE, 'place');
		fake.setPackEnabled('alpha', false);
		fake.step(0.1);
		expect(a.ticks).toBe(0);
		expect(b.ticks).toBe(1);
		expect([...b.api!.tracked()].map((c) => c.id)).toEqual([MINE]);
		expect(fake.listenerCount()).toBeGreaterThan(0);
		fake.setPackEnabled('beta', false);
		expect(fake.listenerCount()).toBe(0);
	});

	it('a pack switched on later gets the tracked set built from the world', () => {
		const A = spy('alpha', ['probe_shooter']), B = spy('beta', ['probe_mine']);
		const fake = createFakeHost({ packs: [A.pack, B.pack], active: ['alpha'] });
		fake.loadFlat(16, 16);
		fake.edit(266, 22, 264, MINE, 'place'); // alpha does not track it
		fake.setPackEnabled('beta', true);
		expect([...B.seen.api!.tracked()].map((c) => c.id)).toEqual([MINE]);
		expect(fake.core.inspect().running).toEqual(['alpha', 'beta']);
	});
});

describe('init and teardown', () => {
	it('a pack whose init throws is stopped with its HUD line; the other pack runs', () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const bad: PackDef = { ...probe, name: 'bad', label: 'Bad', rules: () => ({ init: () => { throw new Error('no init'); } }) };
		const good = spy('good', []);
		const fake = createFakeHost({ packs: [bad, good.pack], active: ['bad', 'good'] });
		fake.step(0.1);
		expect(fake.out.lines.get('bad')).toBe('Bad stopped. Start the world again.');
		expect(good.seen.ticks).toBe(1);
		expect(err).toHaveBeenCalledTimes(1);
		expect(String(err.mock.calls[0][0])).toContain('bad');
	});

	it('a pack with no rules (blocks and research only) runs without a hook and shows no stopped line', () => {
		const quiet: PackDef = { ...probe, name: 'quiet', rules: undefined };
		const fake = createFakeHost({ packs: [quiet], active: ['quiet'] });
		fake.step(1);
		expect(fake.out.lines.get('quiet') ?? null).toBeNull();
		expect(fake.enabledPacks()).toEqual(['quiet']);
	});

	it('names in the starting list that the build lacks are ignored; a repeated name starts the pack once', () => {
		const A = spy('alpha', []);
		const fake = createFakeHost({ packs: [A.pack], active: ['ghost', 'alpha', 'alpha'] });
		expect(fake.enabledPacks()).toEqual(['alpha']);
	});
});

describe('the solo roster (Mod API v3)', () => {
	it('the roster holds me before init (an init-time HUD line reaches him); one onJoin after init, one onLeave at stop, none extra', () => {
		const log: string[] = [];
		const s = spy('solo', [], {});
		const pack: PackDef = {
			...s.pack,
			rules: () => ({
				init: (api) => {
					log.push(`init:${api.players().map((p) => p.id).join(',')}`);
					api.hud.line(0, 'at init', { row: 'r' });
					return { onJoin: (p) => log.push(`join:${p.id}`), onLeave: (p, why) => log.push(`leave:${p.id}:${why}`) };
				},
			}),
		};
		const fake = createFakeHost({ packs: [pack], active: ['solo'] });
		expect(fake.hudOf(0).get('solo:r')?.text).toBe('at init');
		expect(fake.core.roster().map((p) => p.id)).toEqual([0]);
		fake.step(1);
		fake.dispose();
		expect(log).toEqual(['init:0', 'join:0', 'leave:0:exit']);
	});

	it('a HUD line or toast for an id that is not on the roster is dropped; a join or leave call in solo changes nothing', () => {
		const s = spy('solo', []);
		const fake = createFakeHost({ packs: [s.pack], active: ['solo'] });
		s.seen.api!.hud.line(7, 'nobody', { row: 'r' });
		s.seen.api!.toast(7, 'nobody');
		expect(fake.hudOf(0).size).toBe(0);
		expect(fake.out.toasts).toEqual([]);
		fake.core.playerJoined({ id: 7, key: 'x', name: 'X', x: 0, y: 0, z: 0 });
		expect(fake.core.roster().map((p) => p.id)).toEqual([0]);
	});
});

describe('the tick clock', () => {
	function slowRig(ms: number) {
		const s = spy('slow', [], { tick: () => { fake.clock.advance(ms); } });
		const fake: FakeHost = createFakeHost({ packs: [s.pack], active: ['slow'] });
		return fake;
	}

	it('measures the length of the tick (the hooks included)', () => {
		const fake = slowRig(5);
		fake.step(0.1);
		expect(fake.stats.lastTickMs).toBe(5);
		fake.step(0.1);
		expect(fake.stats.lastTickMs).toBe(5);
	});

	it('a tick over 8 ms warns, at most once a second; a fast tick never warns', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const fast = slowRig(8);
		for (let i = 0; i < 5; i++) fast.step(0.1);
		expect(warn).not.toHaveBeenCalled();
		const slow = slowRig(12);
		for (let i = 0; i < 5; i++) slow.step(0.1); // clock moves 12 ms per tick: all inside one second
		expect(warn).toHaveBeenCalledTimes(1);
		slow.clock.advance(1100);
		slow.step(0.1);
		expect(warn).toHaveBeenCalledTimes(2);
	});
});
