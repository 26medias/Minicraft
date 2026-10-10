import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CrackOverlay } from './crack-overlay';
import { RENDER_SPACE } from './render-space';

const stubLoad = () => new THREE.Texture();

describe('CrackOverlay', () => {
	it('one mesh per key, moved and re-staged in place; clear and retain remove them', () => {
		const scene = new THREE.Scene();
		const o = new CrackOverlay(scene, stubLoad);
		o.set('local', 1, 2, 3, 0);
		o.set('local', 4, 5, 6, 7);
		o.set('p:2', 0, 0, 0, 3);
		expect(scene.children).toHaveLength(2);
		const local = scene.children.find((c) => c.position.x === 4.5) as THREE.Mesh;
		expect(local.position.toArray()).toEqual([4.5, 5.5, 6.5]);
		expect((local.material as THREE.MeshBasicMaterial).depthWrite).toBe(false);

		o.retain(new Set(['local']));
		expect(o.keys()).toEqual(['local']);
		o.clear('local');
		expect(scene.children).toHaveLength(0);
	});

	it('all ten crack textures are found on disk', () => {
		const urls: string[] = [];
		new CrackOverlay(new THREE.Scene(), (url) => { urls.push(url); return new THREE.Texture(); });
		// In order 0..9: a missing destroy_stage_N.png would leave a gap (and a null map).
		expect(urls).toHaveLength(10);
		urls.forEach((u, i) => expect(u).toContain(`destroy_stage_${i}.png`));
	});

	describe('setGroup / clearGroup (area mining: one owner cracks many cells)', () => {
		function cellAt(scene: THREE.Scene, x: number, y: number, z: number): THREE.Mesh | undefined {
			return scene.children.find((c) => c.position.x === x + 0.5 && c.position.y === y + 0.5 && c.position.z === z + 0.5) as THREE.Mesh | undefined;
		}

		it('sets one mesh per cell, at the right positions', () => {
			const scene = new THREE.Scene();
			const o = new CrackOverlay(scene, stubLoad);
			const cells = [];
			for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) cells.push({ x, y: 10, z });
			o.setGroup('local', cells, 2);
			expect(scene.children).toHaveLength(9);
			expect(o.keys().filter((k) => k.startsWith('local#'))).toHaveLength(9);
			for (const c of cells) expect(cellAt(scene, c.x, c.y, c.z)).toBeDefined();
		});

		it('a later, smaller setGroup leaves exactly the new count (no leftover meshes)', () => {
			const scene = new THREE.Scene();
			const o = new CrackOverlay(scene, stubLoad);
			const nine = [];
			for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) nine.push({ x, y: 10, z });
			o.setGroup('local', nine, 1);
			expect(scene.children).toHaveLength(9);

			const three = nine.slice(0, 3);
			o.setGroup('local', three, 1);
			expect(scene.children).toHaveLength(3);
			expect(o.keys().filter((k) => k.startsWith('local#'))).toHaveLength(3);
		});

		it('clearGroup removes every mesh of the group', () => {
			const scene = new THREE.Scene();
			const o = new CrackOverlay(scene, stubLoad);
			o.setGroup('local', [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }], 0);
			o.set('p:2', 5, 5, 5, 3);
			o.clearGroup('local');
			expect(o.keys()).toEqual(['p:2']);
			expect(scene.children).toHaveLength(1);
		});

		it('retain(keep with the bare group key) keeps every local#i and drops a bare key not in keep', () => {
			const scene = new THREE.Scene();
			const o = new CrackOverlay(scene, stubLoad);
			o.setGroup('local', [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }], 0);
			o.set('p:7', 9, 9, 9, 1);
			o.retain(new Set(['local']));
			expect(o.keys().sort()).toEqual(['local#0', 'local#1', 'local#2']);
		});

		it('retain(keep without the group) drops the whole local group', () => {
			const scene = new THREE.Scene();
			const o = new CrackOverlay(scene, stubLoad);
			o.setGroup('local', [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }], 0);
			o.set('p:7', 9, 9, 9, 1);
			o.retain(new Set(['p:7']));
			expect(o.keys()).toEqual(['p:7']);
		});
	});
});

describe('mod cracks (siege spec B §4): clearPrefix and the retain skip', () => {
	const cell = (x: number) => ({ x, y: 5, z: 5 });

	it('clearPrefix removes the pack\'s single keys and groups, and nothing else (catches a prefix that matches too much or too little)', () => {
		const scene = new THREE.Scene();
		const o = new CrackOverlay(scene, stubLoad);
		o.set('mod:siege:a', 0, 0, 0, 1);
		o.setGroup('mod:siege:treasure', [cell(1), cell(2)], 3);
		o.set('mod:siege2:a', 0, 0, 0, 1);
		o.set('mod:other:a', 0, 0, 0, 1);
		o.setGroup('local', [cell(7)], 0);
		o.set('p:3', 9, 9, 9, 1);
		o.clearPrefix('mod:siege:');
		expect(o.keys().sort()).toEqual(['local#0', 'mod:other:a', 'mod:siege2:a', 'p:3']);
		expect(scene.children).toHaveLength(4);
		o.clearPrefix('mod:siege:'); // again: a no-op
		expect(scene.children).toHaveLength(4);
	});

	it('retain never drops a mod key (the multiplayer sweep keeps only local and the miners), but still drops a stopped miner', () => {
		const scene = new THREE.Scene();
		const o = new CrackOverlay(scene, stubLoad);
		o.setGroup('mod:siege:treasure', [cell(1), cell(2)], 3);
		o.set('mod:siege:attack', 0, 0, 0, 1);
		o.setGroup('p:7', [cell(3)], 2);
		o.set('p:8', 4, 4, 4, 1);
		o.setGroup('local', [cell(9)], 0);
		// What main.ts passes each frame while a friend mines: 'local' and 'p:<id>' only.
		o.retain(new Set(['local', 'p:7']));
		expect(o.keys().sort()).toEqual(['local#0', 'mod:siege:attack', 'mod:siege:treasure#0', 'mod:siege:treasure#1', 'p:7#0']);
		o.retain(new Set()); // nobody mining: only the pack's cracks are left
		expect(o.keys().sort()).toEqual(['mod:siege:attack', 'mod:siege:treasure#0', 'mod:siege:treasure#1']);
		o.clearPrefix('mod:siege:');
		expect(scene.children).toHaveLength(0);
	});
});

describe('crack overlay on a wrap world', () => {
	it('draws a crack across the seam at its image next to the camera', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(511.5, 511.5); // camera at render x 511.5
		const scene = new THREE.Scene();
		const o = new CrackOverlay(scene, () => new THREE.Texture());
		o.set('local', 0, 100, 5, 3); // block x 0 is one block east of the camera, across the seam
		const mesh = scene.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
		expect(mesh.position.x).toBe(512.5);
		RENDER_SPACE.reset(false);
	});
});
