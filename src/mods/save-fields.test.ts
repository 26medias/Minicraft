import { describe, it, expect } from 'vitest';
import type { PlayerSave, WorldSave } from '../persistence/adapter';

// The three optional save fields (mod system spec §6) are types only in S1; S4 writes them, S23 reads them.
// This file fails `npm run typecheck` (not at run time) if one of them goes missing or changes shape.
describe('the optional save fields (spec §6)', () => {
	it('PlayerSave takes research and treasure (a position, or null for granted-not-placed); WorldSave takes mods', () => {
		const player: Pick<PlayerSave, 'research' | 'treasure'> = { research: ['probe_research'], treasure: { x: 1, y: 2, z: 3 } };
		const granted: Pick<PlayerSave, 'treasure'> = { treasure: null };
		const never: Pick<PlayerSave, 'research' | 'treasure'> = {};
		const mods: Pick<WorldSave, 'mods'> = { mods: { enabled: ['probe'], storage: { probe: { k: 1 } } } };
		expect(player.research).toEqual(['probe_research']);
		expect(granted.treasure).toBeNull();
		expect(never.treasure).toBeUndefined();
		expect(mods.mods?.enabled).toEqual(['probe']);
	});
});
