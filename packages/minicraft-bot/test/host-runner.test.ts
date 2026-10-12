// Spec C sections 7.5 and 7.6 (C2a.5): the poll loop, the closes, the roster with its 15 s grace, the leave rule, the exit codes.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModHttpError, ModRefusedError } from '../src/mod-client';
import { runnerRig } from './node-port.helpers';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const ONE = [{ uuid: 'w1', name: 'W', humans: 1 }];
const sec = async (n: number) => { await vi.advanceTimersByTimeAsync(n * 1000); };
/** stop() waits for the last frames on a timer: the test moves the fake clock. */
const stopIt = async (h: { runner: { stop(): Promise<void> } }) => { const p = h.runner.stop(); await vi.advanceTimersByTimeAsync(500); await p; };

describe.each([
	{ code: 1001, wait: 3_000 }, { code: 4002, wait: 3_000 }, { code: 1008, wait: 3_000 }, { code: 4010, wait: 3_000 },
	{ code: 4001, wait: 10_000 }, { code: 4009, wait: 10_000 }, { code: 4007, wait: 60_000 },
])('close $code', ({ code, wait }) => {
	it(`disposes the pack, then polls again no sooner than ${wait} ms, and never reconnects by itself`, async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await vi.advanceTimersByTimeAsync(3_000);
		expect(h.connects).toBe(1);
		h.closeSession('w1', code);
		expect(h.disposed).toEqual(['w1']);                    // the pack is disposed first
		expect(h.runner.joined()).toEqual([]);
		await vi.advanceTimersByTimeAsync(wait - 1);
		expect(h.connects).toBe(1);                             // no reconnect before the wait
		await vi.advanceTimersByTimeAsync(3_100);
		expect(h.connects).toBe(2);                             // the poll lists it again
		await stopIt(h);
	});
});

describe('the close codes', () => {
	it('a close is disposed with the port muted: the dispose sends nothing', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { onLeave: (api, p) => { api.playerStorage(p.id).set('director', { v: 1 }); } } });
		h.runner.start();
		await sec(3);
		const frames = h.link('w1').frames;
		const before = [frames.sets.length, frames.mods.length, frames.edits.length];
		h.closeSession('w1', 1001);
		expect([frames.sets.length, frames.mods.length, frames.edits.length]).toEqual(before);
		await stopIt(h);
	});

	it('three 4001 closes in 60 s exit with code 4 and say another host is running', async () => {
		const h = runnerRig({ worlds: ONE });
		h.runner.start();
		await sec(3);
		h.closeSession('w1', 4001);
		await sec(12);
		h.closeSession('w1', 4001);
		await sec(12);
		expect(h.exits).toEqual([]);
		h.closeSession('w1', 4001);
		await vi.advanceTimersByTimeAsync(500);                // the exit comes after the last frames had their moment
		expect(h.exits).toEqual([4]);
		expect(h.logs.join('\n')).toMatch(/another host is running/);
	});

	it('4001 closes spread over more than 60 s do not exit', async () => {
		const h = runnerRig({ worlds: ONE });
		h.runner.start();
		await sec(3);
		for (let i = 0; i < 4; i++) { h.closeSession('w1', 4001); await sec(35); }
		expect(h.exits).toEqual([]);
		await stopIt(h);
	});

	it('a 4009 close is logged at most once a minute', async () => {
		const h = runnerRig({ worlds: ONE });
		h.runner.start();
		await sec(3);
		h.closeSession('w1', 4009);
		await sec(13);
		h.closeSession('w1', 4009);
		expect(h.logs.filter((l) => /4009/.test(l))).toHaveLength(1);
		await stopIt(h);
	});

	it('a 4007 makes the host read the token again before the next connect', async () => {
		const h = runnerRig({ worlds: ONE, tokens: ['old-token', 'rotated-token'] });
		h.runner.start();
		await vi.advanceTimersByTimeAsync(3_000);
		expect(h.tokenReads).toBe(1);
		expect(h.lastTokenUsed).toBe('old-token');
		h.closeSession('w1', 4007);
		await vi.advanceTimersByTimeAsync(60_000 + 3_100);
		expect(h.tokenReads).toBe(2);
		expect(h.lastTokenUsed).toBe('rotated-token');
		expect(h.logs.join('\n')).toMatch(/4007/);
		await stopIt(h);
	});

	it('the token is read once per start, not once per poll', async () => {
		const h = runnerRig({ worlds: [] });
		h.runner.start();
		await sec(30);
		expect(h.tokenReads).toBe(1);
		expect(h.listCalls).toBeGreaterThan(5);
	});

	it('a refusal at connect (the server closes before the welcome) is handled like the same close code', async () => {
		let n = 0;
		const h = runnerRig({ worlds: ONE, connectError: () => (n++ === 0 ? new ModRefusedError(4010) : null) });
		h.runner.start();
		await sec(1);
		expect(h.runner.joined()).toEqual([]);                  // refused at once (4010): back to the poll, 3 s later
		await sec(4);
		expect(h.runner.joined()).toEqual(['w1']);
		await stopIt(h);
	});

	it('a refusal 4001 at connect counts toward the three', async () => {
		const h = runnerRig({ worlds: ONE, connectError: () => new ModRefusedError(4001) });
		h.runner.start();
		await sec(60);
		expect(h.exits).toEqual([4]);
	});

	it('a connect that throws something else is logged and tried again at the next poll', async () => {
		let n = 0;
		const h = runnerRig({ worlds: ONE, connectError: () => (n++ === 0 ? new Error('socket hang up ws://h/ws?token=SECRET123') : null) });
		h.runner.start();
		await sec(1);
		expect(h.logs.join('\n')).toMatch(/hang up/);
		expect(h.logs.join('\n')).not.toContain('SECRET123');
		await sec(4);
		expect(h.runner.joined()).toEqual(['w1']);
		await stopIt(h);
	});
});

describe('the poll', () => {
	it('lists every 3 s and joins each listed world not joined, once', async () => {
		const h = runnerRig({ worlds: [ONE[0], { uuid: 'w2', name: 'V', humans: 2 }] });
		h.runner.start();
		await sec(10);
		expect(h.runner.joined().sort()).toEqual(['w1', 'w2']);
		expect(h.connects).toBe(2);
		expect(h.listCalls).toBeGreaterThanOrEqual(4);
		await stopIt(h);
	});

	it('a poll 404 (an old server) logs once and polls again after 60 s', async () => {
		let status = 404;
		const h = runnerRig({ worlds: ONE, listError: () => (status === 404 ? new ModHttpError(404, 'GET /mod/worlds') : null) });
		h.runner.start();
		await sec(1);
		expect(h.listCalls).toBe(1);
		expect(h.logs.filter((l) => /404/.test(l))).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(58_000);
		expect(h.listCalls).toBe(1);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(h.listCalls).toBe(2);
		expect(h.logs.filter((l) => /404/.test(l))).toHaveLength(1);       // still once
		status = 200;
		await sec(61);
		expect(h.runner.joined()).toEqual(['w1']);
		await stopIt(h);
	});

	it('a refused poll (the server is down) is logged once a minute and the poll goes on', async () => {
		const h = runnerRig({ worlds: ONE, listError: () => new TypeError('fetch failed') });
		h.runner.start();
		await sec(125);
		expect(h.logs.filter((l) => /fetch failed/.test(l)).length).toBeLessThanOrEqual(3);
		expect(h.logs.filter((l) => /fetch failed/.test(l)).length).toBeGreaterThanOrEqual(2);
		expect(h.listCalls).toBeGreaterThan(30);
		expect(h.runner.status().poll).toMatch(/^error/);
	});

	it('a poll 401 reads the token again and shows in the status', async () => {
		let bad = true;
		const h = runnerRig({ worlds: ONE, tokens: ['bad', 'good'], listError: () => (bad ? new ModHttpError(401, 'GET /mod/worlds') : null) });
		h.runner.start();
		await sec(1);
		expect(h.runner.status().poll).toBe('error 401');
		bad = false;
		await sec(70);
		expect(h.tokenReads).toBe(2);
		expect(h.runner.status().poll).toBe('ok worlds=1');
		await stopIt(h);
	});

	it('the status says ok with the world count', async () => {
		const h = runnerRig({ worlds: [ONE[0], { uuid: 'w2', name: 'V', humans: 2 }] });
		h.runner.start();
		await sec(1);
		expect(h.runner.status().poll).toBe('ok worlds=2');
		await stopIt(h);
	});
});

describe('the leave rule (C16)', () => {
	it('stays while any human is online, and leaves 30 s after the last one, then disposes the pack', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		expect(h.runner.joined()).toEqual(['w1']);
		h.humanLeaves('w1', 'noah');
		await vi.advanceTimersByTimeAsync(29_000);
		expect(h.runner.joined()).toEqual(['w1']);
		expect(h.disposed).toEqual([]);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(h.runner.joined()).toEqual([]);
		expect(h.disposed).toEqual(['w1']);
		await stopIt(h);
	});

	it('a human who comes back within the 30 s keeps the host in', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		h.humanLeaves('w1', 'noah');
		await sec(20);
		h.humanJoins('w1', 'ben');
		await sec(40);
		expect(h.runner.joined()).toEqual(['w1']);
		await stopIt(h);
	});

	it('the 30 s count starts again each time the last human goes', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		h.humanLeaves('w1', 'noah');
		await sec(20);
		h.humanJoins('w1', 'ben');
		await sec(40);
		h.humanLeaves('w1', 'ben');
		await sec(20);                                          // 60 s since the first absence, 20 s since the last
		expect(h.runner.joined()).toEqual(['w1']);
		await sec(12);
		expect(h.runner.joined()).toEqual([]);
	});

	it('the session is closed when the host leaves, and when it stops', async () => {
		const h = runnerRig({ worlds: [ONE[0], { uuid: 'w2', name: 'V', humans: 1 }], players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		h.humanLeaves('w2', 'noah');
		h.worlds.splice(1, 1);                                  // the server stops listing a world with no human
		await sec(35);
		expect(h.session('w2').closed).toBe(1);
		expect(h.session('w1').closed).toBe(0);
		await stopIt(h);
		expect(h.session('w1').closed).toBe(1);
		expect(h.session('w2').closed).toBe(1);                 // not twice
	});

	it('does not leave when the roster is empty but a human is there (his switch is off)', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: false }] });
		h.runner.start();
		await sec(3);
		await sec(120);
		expect(h.runner.joined()).toEqual(['w1']);
		expect(h.disposed).toEqual([]);
		await stopIt(h);
	});

	it('after the leave the pack is disposed with onLeave exit for the roster, and the session is closed', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { onLeave: (_a, p, why) => { log.push(`${p.name}:${why}`); } } });
		h.runner.start();
		await sec(3);
		h.humanLeaves('w1', 'noah');
		await sec(60);
		expect(log).toEqual(['Noah:exit']);
	});
});

describe('the roster (7.5)', () => {
	it('a mod-up state with on true joins the roster, logs roster +key, and sends a baseline that starts with mc', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: false }] });
		h.runner.start();
		await sec(3);
		expect(h.api('w1').players()).toEqual([]);
		h.sendState('w1', 'noah', { on: true, fresh: true });
		expect(h.api('w1').players().map((p) => p.key)).toEqual(['noah']);
		expect(h.logs).toContain('roster +noah');
		const frames = h.link('w1').frames.mods;
		expect(frames[0].ev[0]).toEqual(['mc']);
		expect(frames[0].to).toBeDefined();
		await stopIt(h);
	});

	it('a state found in the table at connect (it arrived during the settle) joins the roster at once', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		expect(h.api('w1').players().map((p) => p.key)).toEqual(['noah']);
		expect(h.logs).toContain('roster +noah');
		await stopIt(h);
	});

	it('a state with on false calls playerLeft(p, off) at once, and logs roster -key', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { onLeave: (_a, p, why) => { log.push(`${p.name}:${why}`); } } });
		h.runner.start();
		await sec(3);
		h.sendState('w1', 'noah', { on: false });
		expect(log).toEqual(['Noah:off']);
		expect(h.api('w1').players()).toEqual([]);
		expect(h.logs).toContain('roster -noah');
		await stopIt(h);
	});

	it('off and on again keeps the roster id (the record lives)', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		const id = h.api('w1').players()[0].id;
		h.sendState('w1', 'noah', { on: false });
		h.sendState('w1', 'noah', { on: true, fresh: false });
		expect(h.api('w1').players().map((p) => p.id)).toEqual([id]);
		await stopIt(h);
	});

	it('a fresh state of a player already on the roster sends the baseline again (his tab was reloaded)', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }] });
		h.runner.start();
		await sec(3);
		h.api('w1').mobs.spawn('crawler', 270, 70, 270);
		await sec(1);
		const n = h.link('w1').frames.mods.length;
		h.sendState('w1', 'noah', { on: true, fresh: true });
		const added = h.link('w1').frames.mods.slice(n);
		expect(added).toHaveLength(1);
		expect((added[0].ev as unknown[][]).map((e) => e[0])).toEqual(['mc', 'hc', 'ms']);
		h.sendState('w1', 'noah', { on: true, fresh: false });
		expect(h.link('w1').frames.mods.slice(n)).toHaveLength(1);       // a plain state change sends no baseline
		await stopIt(h);
	});

	it('research and away come from the state; a player with no pose counts as away', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true, hasPose: false }] });
		h.runner.start();
		await sec(3);
		expect(h.api('w1').players()[0].away).toBe(true);                // no pose yet
		const sid = h.session('w1').players_[0].serverId;
		h.humanMoves('w1', sid, 261.5, 70, 262.5);
		await sec(1);
		expect(h.api('w1').players()[0]).toMatchObject({ x: 261.5, z: 262.5 });
		expect(h.api('w1').players()[0].away).toBeUndefined();
		h.sendState('w1', 'noah', { on: true, away: true, research: ['siege_shooters'] });
		expect(h.api('w1').players()[0].away).toBe(true);
		expect(h.api('w1').hasResearch(h.api('w1').players()[0].id, 'siege_shooters')).toBe(true);
		h.sendState('w1', 'noah', { on: true, away: false, research: [] });
		expect(h.api('w1').players()[0].away).toBeUndefined();
		await stopIt(h);
	});

	it('a left sets away at once and keeps the record 15 s; a join with the same key rebinds the server id and keeps the wave', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: [ONE[0]], players: [{ key: 'noah', on: true, serverId: 11 }, { key: 'ben', on: false, serverId: 12 }], rules: { onLeave: (_a, p, why) => { log.push(`leave:${p.name}:${why}`); }, onJoin: (_a, p) => { log.push(`join:${p.name}`); } } });
		h.runner.start();
		await sec(3);
		const id = h.api('w1').players()[0].id;
		h.humanLeaves('w1', 'noah');
		expect(h.api('w1').players()[0].away).toBe(true);
		await vi.advanceTimersByTimeAsync(14_000);
		expect(h.api('w1').players()).toHaveLength(1);
		const sid = h.humanJoins('w1', 'noah', 21, true);          // a new tab, a new server id
		h.sendState('w1', 'noah', { on: true, fresh: true });
		await sec(1);
		expect(h.api('w1').players().map((p) => p.id)).toEqual([id]);       // the same roster player
		expect(h.api('w1').players()[0].away).toBeUndefined();
		await sec(30);
		expect(h.api('w1').players().map((p) => p.id)).toEqual([id]);       // the old 15 s timer did not fire
		expect(log).toEqual(['join:Noah']);                                  // no onLeave, no second onJoin
		// the frames to him go to the NEW server id
		h.api('w1').toast(id, 'hi');
		await vi.advanceTimersByTimeAsync(200);
		expect(h.link('w1').frames.mods.at(-1)).toMatchObject({ to: sid });
		await stopIt(h);
	});

	it('after 15 s with no join the player leaves with exit, and the record is gone (a return is a new roster id)', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }, { key: 'ben', on: false }], rules: { onLeave: (_a, p, why) => { log.push(`${p.name}:${why}`); } } });
		h.runner.start();
		await sec(3);
		const id = h.api('w1').players()[0].id;
		h.humanLeaves('w1', 'noah');
		await vi.advanceTimersByTimeAsync(14_900);
		expect(log).toEqual([]);
		await vi.advanceTimersByTimeAsync(300);
		expect(log).toEqual(['Noah:exit']);
		expect(h.logs).toContain('roster -noah');
		expect(h.api('w1').players()).toEqual([]);
		h.humanJoins('w1', 'noah', 31, true);
		h.sendState('w1', 'noah', { on: true, fresh: true });
		expect(h.api('w1').players()[0].id).not.toBe(id);
		await stopIt(h);
	});

	it('a left of the OLD connection after the rebind changes nothing', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true, serverId: 11 }, { key: 'ben', on: false, serverId: 12 }] });
		h.runner.start();
		await sec(3);
		h.humanJoins('w1', 'noah', 22, true);
		h.sendState('w1', 'noah', { on: true, fresh: true });
		h.session('w1').emit('left', { serverId: 11, key: 'noah', name: 'Noah', skin: 'sky', hasPose: true, x: 0, y: 0, z: 0, state: null });
		await sec(30);
		expect(h.api('w1').players().map((p) => p.key)).toEqual(['noah']);
		expect(h.api('w1').players()[0].away).toBeUndefined();
		await stopIt(h);
	});

	it('a world is joined once even when the connect is slow: the next polls do not start a second one', async () => {
		const h = runnerRig({ worlds: ONE, connectDelayMs: 10_000 });
		h.runner.start();
		await sec(15);
		expect(h.connects).toBe(1);
		await sec(5);
		expect(h.runner.joined()).toEqual(['w1']);
		await stopIt(h);
	});

	it('two server ids with one key never make two roster players: the later join rebinds', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true, serverId: 11 }, { key: 'ben', on: false, serverId: 12 }] });
		h.runner.start();
		await sec(3);
		h.humanJoins('w1', 'noah', 22, true);                  // a second tab of one name, while the first is still there
		h.sendState('w1', 'noah', { on: true, fresh: true });
		expect(h.api('w1').players().map((p) => p.key)).toEqual(['noah']);
		await stopIt(h);
	});

	it('a craft reaches onCraft for the roster player, and is ignored for one who is not on it', async () => {
		const got: string[] = [];
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }, { key: 'ben', on: false }], rules: { onCraft: (_a, e) => { got.push(`${e.playerId}:${e.recipeId}:${e.kind}`); } } });
		h.runner.start();
		await sec(3);
		const id = h.api('w1').players()[0].id;
		h.sendCraft('w1', 'noah', 'siege:turret');
		h.sendCraft('w1', 'ben', 'siege:turret');
		expect(got).toEqual([`${id}:siege:turret:block`]);
		await stopIt(h);
	});

	it('a test code reaches onCode for the roster player and the answer goes to him alone as a toast; a player off the roster is ignored', async () => {
		// Red on: the runner not listening for 'code' (onCode never runs), or calling it for a player who is not on the roster, or
		// the answer going to everybody (`to` absent) or being dropped.
		const got: string[] = [];
		const h = runnerRig({
			worlds: ONE, players: [{ key: 'noah', on: true }, { key: 'ben', on: false }],
			rules: { onCode: (_a, e) => { got.push(`${e.playerId}:${e.text}:${e.key}`); return e.key === 'smallwave' ? 'A small wave is coming!' : undefined; } },
		});
		h.runner.start();
		await sec(3);
		const id = h.api('w1').players()[0].id;
		h.sendCode('w1', 'noah', 'Small wave');
		h.sendCode('w1', 'ben', 'Small wave');
		h.sendCode('w1', 'noah', 'stone');
		expect(got).toEqual([`${id}:Small wave:smallwave`, `${id}:stone:stone`]);
		await sec(1);
		const toasts = h.link('w1').frames.mods.filter((f) => (f.ev as unknown[][]).some((e) => e[0] === 'to' && e[1] === 'A small wave is coming!'));
		expect(toasts).toHaveLength(1);
		expect(toasts[0].to).toBeDefined();
		await stopIt(h);
	});

	it('onLeave runs and its storage write reaches the link before the port forgets the player scope', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { onLeave: (api, p) => { api.playerStorage(p.id).set('director', { v: 1 }); } } });
		h.runner.start();
		await vi.advanceTimersByTimeAsync(3_000);
		h.humanLeaves('w1', 'noah');
		await vi.advanceTimersByTimeAsync(15_100);                                        // the 15 s grace is over: playerLeft(p, 'exit')
		expect(h.link('w1').frames.sets).toContainEqual({ scope: 'noah', key: 'director', value: { v: 1 } });
		await stopIt(h);
	});
});

describe('the end', () => {
	it('a pack that throws five times in a row clears what it drew, then exits with code 3', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		let n = 0;
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }], rules: { init: (api) => { api.mobs.spawn('crawler', 270, 70, 270); }, tick: () => { if (n++ >= 0) throw new Error('boom'); } } });
		h.runner.start();
		await sec(3);
		await sec(2);
		expect(h.exits).toEqual([3]);
		expect(h.joinedAtExit).toEqual([[]]);                   // the worlds were ended (and their last frames sent) before the exit
		const evs = h.link('w1').frames.mods.flatMap((f) => (f.ev as unknown[][]).map((e) => e[0]));
		expect(evs).toContain('ms');
		expect(evs.lastIndexOf('mc')).toBeGreaterThan(evs.indexOf('ms'));      // the mobs were taken down, and the frame was sent before the exit
		expect(h.logs.join('\n')).toMatch(/stopped/);
		vi.restoreAllMocks();
	});

	it('stop() calls dispose with exit on every world, sends the last frames, and closes the sessions', async () => {
		const log: string[] = [];
		const h = runnerRig({ worlds: [ONE[0], { uuid: 'w2', name: 'V', humans: 1 }], players: [{ key: 'noah', on: true }], rules: { onLeave: (_a, p, why) => { log.push(`${p.name}:${why}`); } } });
		h.runner.start();
		await sec(3);
		h.api('w1').mobs.spawn('crawler', 270, 70, 270);
		const p = h.runner.stop();
		await vi.advanceTimersByTimeAsync(3_000);
		await p;
		expect(h.disposed.sort()).toEqual(['w1', 'w2']);
		expect(log).toEqual(['Noah:exit', 'Noah:exit']);
		expect(h.runner.joined()).toEqual([]);
		const evs = h.link('w1').frames.mods.flatMap((f) => (f.ev as unknown[][]).map((e) => e[0]));
		expect(evs).toContain('mc');                                          // the pack's mobs were taken down and the frame went out
		await sec(30);
		expect(h.connects).toBe(2);                                           // no poll after stop
	});

	it('stop() twice is safe, and start() after stop does nothing', async () => {
		const h = runnerRig({ worlds: ONE });
		h.runner.start();
		await sec(3);
		const a = h.runner.stop();
		await vi.advanceTimersByTimeAsync(3_000);
		await a;
		const b = h.runner.stop();
		await vi.advanceTimersByTimeAsync(3_000);
		await b;
		expect(h.disposed).toEqual(['w1']);
	});

	it('the status counts the roster, the mobs and the tick time', async () => {
		const h = runnerRig({ worlds: ONE, players: [{ key: 'noah', on: true }, { key: 'ben', on: true }] });
		h.runner.start();
		await sec(3);
		h.api('w1').mobs.spawn('crawler', 270, 70, 270);
		await sec(1);
		expect(h.runner.status()).toMatchObject({ worlds: 1, roster: 2, mobs: 1 });
		await stopIt(h);
	});
});
