// Final review 1, finding 4: the contract of `mod-drawing.ts` says `prepare` runs BEFORE a pack starts, so that its `init` can already spawn
// (the mob renderer must exist). The packs start inside `createHostFor`. main.ts is not unit-testable, so this pins the order of the source:
// a `drawing.prepare(` call, fed with the packs that load on, comes before `createHostFor(`. (The call after the audio exists stays: it
// registers the sounds, and it is safe to repeat because `registerModel` skips a model it already holds.)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');

describe('main.ts prepares the drawing before the packs start', () => {
	it('the first drawing.prepare call is before createHostFor and names the packs of the save', () => {
		const prepare = main.indexOf('drawing.prepare(');
		const host = main.indexOf('createHostFor(\n');
		expect(prepare).toBeGreaterThan(0);
		expect(host).toBeGreaterThan(0);
		expect(prepare).toBeLessThan(host);
		expect(main.slice(prepare, prepare + 120)).toContain('activePackNames(');
	});
});
