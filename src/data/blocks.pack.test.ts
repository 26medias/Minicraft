import { describe, it, expect } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME, faceTexture } from './blocks.data';
import { ACTIVE_PACKS, isDevPack, isDevPackBlock, packOf } from '../mods/registry';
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

	it('the gap between the core and the pack is tombstones: nothing draws, nothing is solid', () => {
		// The production path for unknown ids is a shorter array; the dense test array hides it, so check what the gap is.
		for (const id of [1010, 1099, 1100, 40000, 64999, 65011 - 12]) {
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

	it('the core is unchanged: ids 0-1009 are the same blocks and nothing sits in 1010-64999', () => {
		expect(BLOCKS[1009].name).toBe('treasure_block');
		expect(BLOCKS.slice(1010, 65000).every((b) => b.retired)).toBe(true);
	});
});

describe('the registry over the compiled packs', () => {
	it('under the dev flag ACTIVE_PACKS is the shipped packs plus the test pack, and only the test pack is a dev pack', () => {
		expect(ACTIVE_PACKS.map((p) => p.name)).toEqual([...SHIPPED_PACKS.map((p) => p.name), 'probe']);
		expect(ACTIVE_PACKS.filter(isDevPack).map((p) => p.name)).toEqual(['probe']);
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
	});
});
