import { describe, it, expect } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME, faceTexture } from './blocks.data';
import { ACTIVE_PACKS, isDevPack, isDevPackBlock, packBlocks, packByName, packOf } from '../mods/registry';
import { PENDING_PACKS } from '../mods/pending';
import { SHIPPED_PACKS } from '../mods/shipped';
import ids from '../../mods/_test/ids.json';

// Root project: the dev flag is true, so BLOCKS holds the test pack (mod system spec §3.2).
describe('BLOCKS with the test pack (flag on)', () => {
	it('holds the test pack at the exact ids of its ids.json: 8 + 2 + 1', () => {
		// Catches the merge dropped (BLOCK_BY_NAME.probe_shooter undefined) or ids shifted from ids.json.
		expect(ids).toEqual({ probe_shooter: 65000, probe_mine: 65008, probe_ingredient: 65010 });
		expect(BLOCKS.length).toBe(65011);
		expect(BLOCKS.slice(65000).map((b) => b.name)).toEqual([
			'probe_shooter', 'probe_shooter__e', 'probe_shooter__s', 'probe_shooter__w',
			'probe_shooter__n_empty', 'probe_shooter__e_empty', 'probe_shooter__s_empty', 'probe_shooter__w_empty',
			'probe_mine', 'probe_mine__empty', 'probe_ingredient',
		]);
		for (let i = 0; i < BLOCKS.length; i++) expect(BLOCKS[i].id).toBe(i);
	});

	it('BLOCK_BY_NAME[name] is the first id of the row, and every live name is unique', () => {
		expect(BLOCK_BY_NAME['probe_shooter'].id).toBe(65000);
		expect(BLOCK_BY_NAME['probe_shooter__w_empty'].id).toBe(65007);
		expect(BLOCK_BY_NAME['probe_mine__empty'].id).toBe(65009);
		const live = BLOCKS.filter((b) => !b.retired);
		expect(new Set(live.map((b) => b.name)).size).toBe(live.length);
		expect(Object.keys(BLOCK_BY_NAME).length).toBe(live.length);
	});

	it('the gap between the core and the packs is tombstones: nothing draws, nothing is solid', () => {
		// The production path for unknown ids is a shorter array; the dense test array hides it, so check what the gap is.
		// A gap id is one no compiled pack owns (shipped packs start at 1100 and the test pack at 65000, so the pack ids are not a gap).
		const owned = new Set(packBlocks(ACTIVE_PACKS).map((b) => b.id));
		const gap = [1010, 1099, 40000, 64999, 65011 - 12, ...[1100, 1199].filter((id) => !owned.has(id))];
		expect(gap.length).toBeGreaterThanOrEqual(5);
		for (const id of gap) {
			expect(BLOCKS[id].retired, String(id)).toBe(true);
			expect(BLOCKS[id].textures).toBeNull();
		}
	});

	it('a facing block faces its front tile as faceTexture sees it, and mines as the same row', () => {
		expect(faceTexture(65000, 'nz')).toBe('probe_shooter_front');
		expect(faceTexture(65001, 'px')).toBe('probe_shooter_front');
		expect(faceTexture(65002, 'pz')).toBe('probe_shooter_front');
		expect(faceTexture(65003, 'nx')).toBe('probe_shooter_front');
		expect(faceTexture(65005, 'px')).toBe('probe_shooter_front_empty');
		expect(BLOCKS[65002].variantOf).toBe('probe_shooter');
		expect(BLOCKS[65000].variantOf).toBeUndefined();
		expect(BLOCKS[65010]).toMatchObject({ name: 'probe_ingredient', solid: true });
		expect(BLOCKS[65010].variant).toBeUndefined();
	});

	it('the core is unchanged: ids 0-1009 are the same blocks and nothing but a compiled pack sits in 1010-64999', () => {
		expect(BLOCKS[1009].name).toBe('treasure_block');
		const owned = new Set(packBlocks(ACTIVE_PACKS).map((b) => b.id));
		const stray = BLOCKS.slice(1010, 65000).filter((b) => !b.retired && !owned.has(b.id));
		expect(stray).toEqual([]);
		for (const id of owned) if (id < 65000) expect(BLOCKS[id].retired, String(id)).toBeUndefined();
	});
});

describe('the registry over the compiled packs', () => {
	it('under the dev flag ACTIVE_PACKS is the shipped packs, the test pack, then the pending packs; every pack that is not shipped is a dev pack', () => {
		const pending = PENDING_PACKS.map((p) => p.name);
		expect(ACTIVE_PACKS.map((p) => p.name)).toEqual([...SHIPPED_PACKS.map((p) => p.name), 'probe', ...pending]);
		expect(ACTIVE_PACKS.filter(isDevPack).map((p) => p.name)).toEqual(['probe', ...pending]);
	});

	it('packByName finds a compiled pack by its name and throws for one that is not compiled', () => {
		// Catches a lookup by index or by folder: the order differs between the pending and the shipped state.
		expect(packByName('probe').idRange).toEqual([65000, 65099]);
		expect(packByName('siege').idRange[0]).toBeGreaterThanOrEqual(1100);
		expect(() => packByName('nope')).toThrow(/no compiled pack named nope/);
	});

	it('packOf finds the owner by id range; core ids, gaps and ids above every pack have none', () => {
		expect(packOf(65000)?.name).toBe('probe');
		expect(packOf(65010)?.name).toBe('probe');
		expect(packOf(5)).toBeUndefined();
		expect(packOf(1009)).toBeUndefined();
		expect(packOf(65500)).toBeUndefined();
		expect(isDevPackBlock(65003)).toBe(true);
		expect(isDevPackBlock(5)).toBe(false);
		expect(isDevPackBlock(65500)).toBe(false);
		// A pending pack's tiles may be missing from the atlas on disk (a dev pack); a shipped pack's may not.
		const siege = packByName('siege');
		expect(packOf(siege.idRange[0])?.name).toBe('siege');
		expect(isDevPackBlock(siege.idRange[0])).toBe(PENDING_PACKS.includes(siege));
	});
});
