// Spec C section 12 (plan C3a.2): one `mod` frame of 20 moves costs at most 0.5 ms in the browser. CPU time, not wall time.
import { describe, it, expect } from 'vitest';
import { MpModLink, type LinkDeps } from './mp-link';
import { createModDrawing } from './mod-drawing';
import { packByName } from './registry';

const siege = packByName('siege');

/** The 20-line rig: a link over do-nothing engine objects and a clock the test moves. */
function rig() {
	let t = 0;
	let moved = 0;
	let nextId = 1;
	const drawing = createModDrawing({
		packs: [siege],
		makeMobs: () => ({
			registerModel: () => undefined, spawn: () => nextId++, move: () => { moved++; }, hurt: () => undefined, remove: () => undefined,
			update: () => undefined, warm: () => undefined, dispose: () => undefined,
		}),
		warm: () => undefined,
		particles: { spawnPuff: () => undefined, spawnBlast: () => undefined, spawnShot: () => undefined },
		cracks: { setGroup: () => undefined, clearGroup: () => undefined, clearPrefix: () => undefined },
		audio: () => null,
	});
	const deps: LinkDeps = {
		welcome: { you: 1, mods: ['siege'], hosts: ['siege'] }, packs: [siege], send: () => true, drawing,
		hud: { setLine: () => undefined, setBar: () => undefined, clearMod: () => undefined },
		toast: () => undefined, give: () => true, regrantTreasure: () => undefined, onPackOff: () => undefined,
		research: () => [], markCrafted: () => undefined, nowMs: () => t,
	};
	const link = new MpModLink(deps);
	link.setSwitch(true);
	link.onFrame({ t: 'mod', mod: 'siege', n: 0, ev: Array.from({ length: 20 }, (_, i) => ['ms', i + 1, 'zombie', i, 64, i, 0, '#ff8a00']) });
	return { link, advance: (ms: number) => { t += ms; }, moved: () => moved };
}

describe('MpModLink: cost of a frame', () => {
	it('one frame of 20 moves is decoded, queued and applied in 0.5 ms or less of CPU time', () => {
		const r = rig();
		const frameOf = (n: number) => ({ t: 'mod' as const, mod: 'siege', n, ev: Array.from({ length: 20 }, (_, i) => ['mm', i + 1, n + i * 0.01, 64, i, 0.5]) });
		// warm up the JIT, so the number is the steady state a long wave reaches
		for (let n = 1; n <= 200; n++) { r.link.onFrame(frameOf(n)); r.advance(100); r.link.update(0); }
		const frames = Array.from({ length: 100 }, (_, i) => frameOf(1000 + i));
		r.advance(100_000);
		r.link.update(0);                                           // the last warm-up moves are applied now
		const before = r.moved();
		const c0 = process.cpuUsage();
		for (const f of frames) { r.link.onFrame(f); r.advance(100); r.link.update(0); }
		r.advance(1000); r.link.update(0);
		const c = process.cpuUsage(c0);
		const perFrameMs = (c.user + c.system) / 1000 / frames.length;
		expect(r.moved() - before).toBe(100 * 20);                  // every move was applied: the number is not for an empty loop
		expect(perFrameMs).toBeLessThanOrEqual(0.5);                // the budget of the spec
		// This link costs about 0.006 ms. A bound at 0.1 ms still has a wide margin on a slow machine, and it goes red for a link
		// that copies the mob table or rebuilds a map per event, which the 0.5 ms budget alone would let through.
		expect(perFrameMs).toBeLessThanOrEqual(0.1);
	});
});
