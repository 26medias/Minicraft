import { describe, it, expect } from 'vitest';
import { DEVPACK } from './devpack';

describe('the dev flag in the no-pack project', () => {
	it('is false when vitest.nopack.config.ts defines __MC_DEVPACK__ as false', () => {
		// Catches the nopack config sharing the root define: every nopack parity test would then see the test pack.
		expect(DEVPACK).toBe(false);
	});
});
