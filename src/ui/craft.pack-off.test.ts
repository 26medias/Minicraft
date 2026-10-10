// No-pack parity for the craft and inventory side with the compiled packs OFF in the world (mod system spec §10, plan S23.9).
// Two packs are compiled in the root project (the test pack and the pending siege); "off in the world" means EVERY compiled pack is off.
import { describe, it, expect } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import { parityTests } from '../mods/parity.test-utils';

describe('the root project has the test pack and the pending pack compiled', () => {
	it('ACTIVE_PACKS holds both, and the world below switches them all off', () => {
		const names = ACTIVE_PACKS.map((p) => p.name);
		expect(names).toContain('probe');
		expect(names).toContain('siege');
		expect(names).toHaveLength(2);
	});
});

const compiled = new Set(ACTIVE_PACKS.map((p) => p.name));
parityTests('compiled packs off in the world', [], (pack) => !compiled.has(pack));
