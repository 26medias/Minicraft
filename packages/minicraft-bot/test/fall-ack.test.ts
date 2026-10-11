// Spec C C35 (C2a.4): the effects of the fall tick wait for the server's answer to `mod-lose`.
import { describe, it, expect } from 'vitest';
import { NodePort } from '../src/node-port';
import { makePortDeps } from './node-port.helpers';   // a flat world, createLoopback(world), "noah" (roster id 1) with a kingdom at 100,64,100, "ben" (id 2)

describe('the fall effects wait for the ack (C35)', () => {
	const fall = (clock: { t: number }) => {
		const { deps, server, players } = makePortDeps({ nowMs: () => clock.t });
		const port = new NodePort(deps);
		port.beginTick();
		expect(port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }], 'note')).toBe(true);
		port.mobs!.remove(port.mobs!.spawn('siege', 'zombie', 120, 64, 100, 0), 'puff');   // a mob event of the same tick: NOT held
		port.fx!.puff(100, 64, 100, {});
		port.fx!.blast(100, 64, 100, 3);
		port.sound!.play('siege', 'treasure_lost', { x: 100, y: 64, z: 100 }, 1);
		port.toast(2, "Ben's treasure fell.");                                                // the friend toast (player 2 is the friend)
		port.flush(1);
		return { port, server, deps, players };
	};
	const codes = (s: ReturnType<typeof fall>['server']) => s.frames.mods.flatMap((f) => f.ev).map((e) => (e as unknown[])[0]);

	it('holds fp, fb, sd and the friend toast until mod-ack ok, then sends all four; the mob events are not held', () => {
		const clock = { t: 0 };
		const { port, server } = fall(clock);
		expect(server.frames.loses).toHaveLength(1);
		expect(server.frames.loses[0]).toMatchObject({ owner: 'noah', cells: [[100, 64, 100]], note: 'note' });
		expect(codes(server)).toEqual(['ms', 'mr']);                  // the mob spawn and removal of the tick went out at once
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(codes(server).slice(2)).toEqual(['fp', 'fb', 'sd', 'to']);
		expect(server.frames.mods.at(-1)).toMatchObject({ n: 2, to: 2 });     // the toast goes to the friend only
	});

	it('sends none of them on a refusal, and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		server.ackNext({ ok: false, err: 'no-owner' });
		port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['ms', 'mr']);                  // no puff, no blast, no sound, no friend toast
		expect(deps.logged.join('\n')).toMatch(/no-owner/);
	});

	it('sends none of them after the 2 s time-out, and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		clock.t = 2_001; port.tick(); port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['ms', 'mr']);
		expect(deps.logged.join('\n')).toMatch(/time-out/);
	});

	it('an ack that comes after the time-out does nothing', () => {
		const clock = { t: 0 };
		const { port, server } = fall(clock);
		clock.t = 2_001; port.tick();
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['ms', 'mr']);
	});

	it('does not time out at 1,999 ms', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		clock.t = 1_999; port.tick();
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(codes(server).slice(2)).toEqual(['fp', 'fb', 'sd', 'to']);
		expect(deps.logged.join('\n')).not.toMatch(/time-out/);
	});

	it('holds the effects of the fall tick whatever the order of emission, including those before the call', () => {
		const clock = { t: 0 };
		const { deps, server } = makePortDeps({ nowMs: () => clock.t });
		const port = new NodePort(deps);
		port.beginTick();
		port.sound!.play('siege', 'treasure_lost', null, 1);
		port.toast(2, 'before');
		port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }]);
		port.fx!.blast(100, 64, 100, 3);
		port.flush(1);
		expect(server.frames.mods).toEqual([]);                      // everything of the fall tick is held
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(server.frames.mods.flatMap((f) => f.ev).map((e) => (e as unknown[])[0])).toEqual(['sd', 'fb', 'to']);
	});

	it('effects of a tick with no fall go out at once', () => {
		const { deps, server } = makePortDeps();
		const port = new NodePort(deps);
		port.beginTick();
		port.fx!.puff(1, 2, 3, {});
		port.toast(2, 'hello');
		port.flush(1);
		expect(server.frames.mods.flatMap((f) => f.ev).map((e) => (e as unknown[])[0])).toEqual(['fp', 'to']);
	});

	it('a refused call (the host\'s own check) holds nothing and sends no mod-lose', () => {
		const { deps, server } = makePortDeps();
		const port = new NodePort(deps);
		port.beginTick();
		expect(port.loseTreasure(2, [{ x: 100, y: 64, z: 100 }])).toBe(false);          // ben owns no kingdom
		port.fx!.puff(1, 2, 3, {});
		port.flush(1);
		expect(server.frames.loses).toEqual([]);
		expect(server.frames.mods).toHaveLength(1);
	});

	it('treasure() reads null for the owner while his mod-lose is open, and again as the store says after a refusal', () => {
		const { deps, server } = makePortDeps();
		const port = new NodePort(deps);
		expect(port.treasure(1)).toEqual({ x: 100, y: 64, z: 100 });
		port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }]);
		expect(port.treasure(1)).toBeNull();
		expect(port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }])).toBe(false);          // not twice
		server.ackNext({ ok: false, err: 'rate' });
		expect(port.treasure(1)).toEqual({ x: 100, y: 64, z: 100 });
	});
});
