import { describe, it, expect } from 'vitest';
import { checkEarnDesign } from './earn-check';
import { MUTANTS } from './earn-check.mutants';
import { realDesign, realWorld, generatedBlockNames } from './earn-world.test-util';

describe('the design checker catches 64 seeded faults', () => {
	it('has 64 mutants with distinct names', () => {
		// Catches: a mutant deleted to make a run green. 50 come from the design source (mutants.mjs); 7 were added at the second gate of the plan; 7 more were added when the faults of Task 6 Step 8 passed the port.
		expect(MUTANTS.length).toBe(64);
		expect(new Set(MUTANTS.map((m) => m.name)).size).toBe(64);
	});

	for (const m of MUTANTS) {
		it(`catches: ${m.name}`, () => {
			const d = realDesign();
			const w = { ...realWorld(), generated: new Set(generatedBlockNames()) }; // a copy: one mutant may change it
			m.edit(d, w);
			const { problems } = checkEarnDesign(d, w);
			expect(problems.length, 'the checker found nothing').toBeGreaterThan(0);
			expect(problems.some((p) => p.includes(m.expect)), `expected "${m.expect}", got: ${problems.slice(0, 3).join(' | ')}`).toBe(true);
		}, 120_000);
	}
});
