// Treasure Siege final fix pass (review 1, finding 1): leaving a world is not a switch-off. The OLD B6 tests built the saved record by hand,
// so they could not see that a real Quit wrote `off`. Here the pack runs as it ships (`real`), the host's real `dispose()` ends it, and the world
// is loaded again from the record that dispose left behind.
import { describe, it, expect, vi } from 'vitest';
import { armedRecord, fastTuning, makeRig, type Rig } from './rig.test';

vi.setConfig({ testTimeout: 60_000 });

const saved = (r: Rig): Record<string, unknown> => (r.fake.mods.get()?.storage['siege']?.['director'] ?? {}) as Record<string, unknown>;

/** Runs the shipped rules until the stored record shows `want`. */
const toStored = (r: Rig, want: string) => r.until(() => saved(r)['state'] === want, 3000, `stored state ${want}`);

describe('a world exit keeps the state; B6 then reloads it as idle with a halved countdown', () => {
	it.each(['armed', 'idle', 'warn', 'active'])('Quit in %s: the record keeps that state; the next load is idle (armed stays armed) with the first countdown halved', (want) => {
		const first = makeRig({ real: true, tuning: fastTuning(), director: armedRecord(want === 'warn' || want === 'active' ? 'off' : want), chunks: want === 'idle' || want === 'armed' ? 'near' : 'ring' });
		if (want === 'warn' || want === 'active') toStored(first, want);
		else first.run(5);
		expect(saved(first)['state']).toBe(want);
		first.fake.dispose(); // the real host dispose, as Quit calls it (it is not a pack switch-off)
		const record = saved(first);
		expect(record['state']).toBe(want);
		expect(first.fake.enabledPacks()).toEqual([]); // the world ended
		expect(first.fake.mods.get()?.enabled).toEqual(['siege']); // and the pack stays on in the save

		const again = makeRig({ tuning: fastTuning(), director: record, chunks: 'near' });
		const s = again.siege!.state();
		if (want === 'armed') {
			expect(s.state).toBe('armed');
			expect(s.countdownMs).toBe(20_000);
		} else {
			expect(s.state).toBe('idle');
			expect(s.countdownMs).toBe(10_000);
		}
	});

	it('a pack switch-off still writes off, and a load from that record stays off', () => {
		const r = makeRig({ real: true, tuning: fastTuning(), director: armedRecord('off') });
		toStored(r, 'warn');
		r.fake.setPackEnabled('siege', false);
		expect(saved(r)['state']).toBe('off');
		const again = makeRig({ tuning: fastTuning(), director: saved(r), chunks: 'near' });
		expect(again.siege!.state().state).toBe('off');
	});

	it('the wave itself is taken down on exit: no mob, marker or row stays', () => {
		const r = makeRig({ real: true, tuning: fastTuning(), director: armedRecord('off') });
		toStored(r, 'active');
		r.run(10);
		r.fake.dispose();
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
	});
});
