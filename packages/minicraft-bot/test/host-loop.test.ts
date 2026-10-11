// Spec C section 7.3 (C2a.5): a fixed 100 ms grid, no catch-up after a stall.
import { describe, it, expect } from 'vitest';
import { HostLoop } from '../src/host-loop';

/** A clock and a timer queue the test drives by hand. */
function manual() {
	let now = 1000;
	let nextId = 1;
	const timers = new Map<number, { at: number; fn: () => void }>();
	return {
		nowMs: () => now,
		setTimeout: (fn: () => void, ms: number): unknown => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
		clearTimeout: (h: unknown) => { timers.delete(h as number); },
		/** Moves the clock to `t` and fires every timer due, in order. A timer fires AT the time it asked for, unless `lateBy` holds the clock back. */
		advanceTo(t: number) {
			for (;;) {
				const due = [...timers.entries()].filter(([, v]) => v.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
				if (due === undefined) break;
				timers.delete(due[0]);
				now = Math.max(now, due[1].at);
				due[1].fn();
			}
			now = t;
		},
		/** The clock jumps with no timer firing (a stall of the process), then the timers that are due fire, late. */
		stall(ms: number) {
			now += ms;
			for (;;) {
				const due = [...timers.entries()].filter(([, v]) => v.at <= now).sort((a, b) => a[1].at - b[1].at)[0];
				if (due === undefined) break;
				timers.delete(due[0]);
				due[1].fn();
			}
		},
		pending: () => timers.size,
	};
}

describe('HostLoop', () => {
	const make = (m: ReturnType<typeof manual>, over: Partial<ConstructorParameters<typeof HostLoop>[0]> = {}) => {
		const calls: Array<{ dt: number; now: number }> = [];
		const after: number[] = [];
		const logs: string[] = [];
		const loop = new HostLoop({ tick: (dt, now) => { calls.push({ dt, now }); }, after: () => { after.push(m.nowMs()); }, nowMs: m.nowMs, setTimeout: m.setTimeout, clearTimeout: m.clearTimeout, log: (l) => logs.push(l), ...over });
		return { loop, calls, after, logs };
	};

	it('ticks on an absolute 100 ms grid, with dt 0.1, and calls after() each time', () => {
		const m = manual();
		const { loop, calls, after } = make(m);
		loop.start();
		m.advanceTo(1000 + 350);
		expect(calls.map((c) => c.now)).toEqual([1100, 1200, 1300]);
		expect(calls.map((c) => c.dt)).toEqual([0.1, 0.1, 0.1]);
		expect(after).toEqual([1100, 1200, 1300]);
	});

	it('does not drift: a timer that fires 30 ms late does not move the next slot', () => {
		const m = manual();
		const slots: number[] = [];
		const { loop } = make(m, { tick: (_dt, now) => { slots.push(now); } });
		loop.start();
		m.stall(130);                   // the clock reaches 1130 before the 1100 timer runs: it fires 30 ms late
		expect(slots).toEqual([1130]);
		m.advanceTo(1300);              // the next slots are still 1200 and 1300, not 1230 and 1330
		expect(slots).toEqual([1130, 1200, 1300]);
	});

	it('a 2 s stall logs once, ticks once with dt 0.1 (no burst), and resumes on the next grid slot', () => {
		const m = manual();
		const { loop, calls, logs } = make(m);
		loop.start();
		m.advanceTo(1100);
		expect(calls).toHaveLength(1);
		m.stall(2000);                  // the clock reaches 3100 with the 1200 timer still waiting: it fires at once, late by 1900
		expect(calls.length).toBe(2);
		expect(calls[1].dt).toBe(0.1);
		expect(logs).toHaveLength(1);
		expect(logs[0]).toMatch(/stall/);
		expect(logs[0]).toMatch(/1[89]\d\d ms/);
		m.advanceTo(3400);
		expect(calls.slice(2).map((c) => c.now)).toEqual([3200, 3300, 3400]);   // the next grid slots, one tick each
		expect(logs).toHaveLength(1);
	});

	it('a late tick of 400 ms is not a stall: no log, and dt is the real gap', () => {
		const m = manual();
		const { loop, calls, logs } = make(m);
		loop.start();
		m.advanceTo(1100);
		m.stall(400);                   // clock 1500; the 1200 timer is 300 late
		expect(logs).toEqual([]);
		expect(calls[1].dt).toBeCloseTo(0.4, 5);
	});

	it('a tick that throws is logged and the loop goes on', () => {
		const m = manual();
		let n = 0;
		const { loop, logs, after } = make(m, { tick: () => { if (n++ === 0) throw new Error('boom at ws://h/ws?token=SECRET'); } });
		loop.start();
		m.advanceTo(1300);
		expect(logs.join('\n')).toMatch(/tick threw/);
		expect(logs.join('\n')).toMatch(/boom/);
		expect(logs.join('\n')).not.toContain('SECRET');
		expect(after).toHaveLength(3);
	});

	it('stop() clears the timer, and start() twice runs one chain', () => {
		const m = manual();
		const { loop, calls } = make(m);
		loop.start();
		loop.start();
		expect(m.pending()).toBe(1);
		loop.stop();
		expect(m.pending()).toBe(0);
		m.advanceTo(2000);
		expect(calls).toEqual([]);
		loop.start();
		m.advanceTo(2200);
		expect(calls).toHaveLength(2);
	});
});
