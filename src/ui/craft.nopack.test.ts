// No-pack parity for the craft and inventory side (see src/mods/parity.test-utils.ts): the production shape, flag false.
import { describe, it, expect } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import { parityTests } from '../mods/parity.test-utils';

describe('the nopack project has no pack compiled', () => {
	it('ACTIVE_PACKS is empty', () => {
		expect(ACTIVE_PACKS).toHaveLength(0);
	});
});

parityTests('no pack compiled', ACTIVE_PACKS, () => true);
