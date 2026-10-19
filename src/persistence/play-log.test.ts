import { describe, it, expect, beforeEach } from 'vitest';
import { isLocalHost, PlayLog, BEAT_MS, type PlayLogDeps } from './play-log';

describe('PlayLog', () => {
	let t: number;
	let visible: boolean;
	let sent: Array<{ url: string; body: Record<string, unknown> }>;
	let tick: (() => void) | null;
	let ids: number;
	let deps: PlayLogDeps;

	beforeEach(() => {
		t = 10_000;
		visible = true;
		sent = [];
		tick = null;
		ids = 0;
		deps = {
			send: (url, body) => sent.push({ url, body: JSON.parse(body) }),
			now: () => t,
			visible: () => visible,
			setInterval: (fn) => { tick = fn; return 1; },
			clearInterval: () => { tick = null; },
			newId: () => `id-${++ids}`,
		};
	});

	const info = { mode: 'mp' as const, worldId: 'w', worldName: 'World', name: 'Noah', skin: 'alex', bid: 'b' };

	it('reports start, a beat a minute, and the end with the visible time', () => {
		const log = new PlayLog('https://api.example/', info, deps);
		log.start();
		t += BEAT_MS;
		tick!();
		t += 30_000;
		log.end('quit');
		expect(sent.map((s) => s.body.event)).toEqual(['start', 'beat', 'end']);
		expect(sent[0].url).toBe('https://api.example/sessions/id-1');
		expect(sent[0].body).toMatchObject({ ...info, startedAt: 10_000, activeMs: 0 });
		expect(sent[1].body.activeMs).toBe(60_000);
		expect(sent[2].body).toMatchObject({ activeMs: 90_000, endReason: 'quit' });
		expect(tick).toBeNull();
	});

	it('does not count, or beat, while the tab is hidden', () => {
		const log = new PlayLog('u', info, deps);
		log.start();
		t += 10_000;
		visible = false;
		log.visibilityChanged();
		t += BEAT_MS;
		tick!();
		t += 100_000;
		visible = true;
		log.visibilityChanged();
		t += 5_000;
		log.end('closed');
		expect(sent.map((s) => s.body.event)).toEqual(['start', 'end']);
		expect(sent[1].body.activeMs).toBe(15_000);
	});

	it('ends once, and a restart is a new game', () => {
		const log = new PlayLog('u', info, deps);
		log.start();
		log.end('timeup');
		log.end('closed');
		expect(sent.filter((s) => s.body.event === 'end')).toHaveLength(1);
		log.start();
		expect(sent.at(-1)!.url).toBe('u/sessions/id-2');
	});

	it('swallows a failing send', () => {
		deps.send = () => { throw new Error('offline'); };
		const log = new PlayLog('u', info, deps);
		expect(() => { log.start(); log.end('quit'); }).not.toThrow();
	});
});

describe('isLocalHost', () => {
	it('tells dev and LAN hosts from the site', () => {
		for (const h of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.5', '172.16.0.1', 'box.local', '[::1]']) expect(isLocalHost(h)).toBe(true);
		for (const h of ['noah.leap-forward.ca', '172.32.0.1', '8.8.8.8']) expect(isLocalHost(h)).toBe(false);
	});
});

describe('PlayLog: the earn numbers', () => {
	let sent: Array<{ body: Record<string, unknown> }>;
	let tick: (() => void) | null;
	let deps: PlayLogDeps;
	const info = { mode: 'solo' as const, worldId: 'w', worldName: 'World', name: null, skin: null, bid: 'b' };
	const six = { mined: 1, placed: 2, crafted: 3, cards: 4, stickers: 5, pinned: 1 as const };

	beforeEach(() => {
		sent = [];
		tick = null;
		deps = {
			send: (_url, body) => sent.push({ body: JSON.parse(body) }),
			now: () => 10_000,
			visible: () => true,
			setInterval: (fn) => { tick = fn; return 1; },
			clearInterval: () => { tick = null; },
			newId: () => 'id',
		};
	});

	it('beat and end carry earn when getEarn gives numbers; start does not', () => {
		const log = new PlayLog('u', info, { ...deps, getEarn: () => six });
		log.start();
		tick!();
		log.end('quit');
		expect(sent.map((s) => 'earn' in s.body)).toEqual([false, true, true]);
		expect(sent[1].body.earn).toEqual(six);
		expect(sent[2].body.earn).toEqual(six);
	});
	it('no getEarn, or null (R2 off): no earn key in any report', () => {
		for (const d of [deps, { ...deps, getEarn: () => null }]) {
			sent = [];
			const log = new PlayLog('u', info, d);
			log.start();
			tick!();
			log.end('closed');
			expect(sent.map((s) => 'earn' in s.body)).toEqual([false, false, false]);
		}
	});
	it('reads the numbers fresh at each report', () => {
		let n = 0;
		const log = new PlayLog('u', info, { ...deps, getEarn: () => ({ ...six, mined: ++n }) });
		log.start();
		tick!();
		tick!();
		expect(sent.slice(1).map((s) => (s.body.earn as { mined: number }).mined)).toEqual([1, 2]);
	});
	it('a getEarn that throws or gives a bad object never stops the report and sends no earn', () => {
		for (const getEarn of [() => { throw new Error('boom'); }, () => ({ ...six, mined: -1 }) as never]) {
			sent = [];
			const log = new PlayLog('u', info, { ...deps, getEarn });
			log.start();
			tick!();
			log.end('quit');
			expect(sent.map((s) => s.body.event)).toEqual(['start', 'beat', 'end']);
			expect(sent.some((s) => 'earn' in s.body)).toBe(false);
		}
	});
});
