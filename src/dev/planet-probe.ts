import * as THREE from 'three';
import type { Renderer } from '../engine/render/renderer';
import { RENDER_SPACE } from '../engine/render/render-space';
import { PLANET_UNIFORMS, bendPoint, wirePlanet } from '../engine/render/planet-bend';

/**
 * DEV only (spec §7 test 13): renders one wired 1-px point per game-space position (drawn at its image nearest the
 * camera, like every chunk) with the live camera and uniforms, and returns where the GPU drew it next to where the TS twin says it should be (both in pixels of a 256² target).
 */
export function planetProbe(renderer: Renderer, points: Array<[number, number, number]>): Array<{ gpu: [number, number] | null; ts: [number, number] }> {
	const size = 256;
	const target = new THREE.WebGLRenderTarget(size, size);
	const cam = renderer.camera.clone();
	cam.aspect = 1;
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
	const material = new THREE.PointsMaterial({ color: 0xffffff, size: 1, sizeAttenuation: false, fog: false });
	wirePlanet(material, { squash: true });
	const out: Array<{ gpu: [number, number] | null; ts: [number, number] }> = [];
	const buf = new Uint8Array(size * size * 4);
	for (const gp of points) {
		const p: [number, number, number] = [RENDER_SPACE.renderX(gp[0]), gp[1], gp[2]];
		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0);
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
		scene.add(new THREE.Points(geo, material));
		renderer.gl.setRenderTarget(target);
		renderer.gl.render(scene, cam);
		renderer.gl.readRenderTargetPixels(target, 0, 0, size, size, buf);
		renderer.gl.setRenderTarget(null);
		let best = -1, bx = 0, by = 0;
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const v = buf[(y * size + x) * 4];
			if (v > best) { best = v; bx = x; by = y; }
		}
		const q = bendPoint({ x: p[0], y: p[1], z: p[2] }, cam.position, PLANET_UNIFORMS.uCurve.value, PLANET_UNIFORMS.uSquash.value, { x: 0, y: 0, z: 0 });
		const v = new THREE.Vector3(q.x, q.y, q.z).project(cam);
		out.push({ gpu: best > 0 ? [bx + 0.5, by + 0.5] : null, ts: [((v.x + 1) / 2) * size, ((v.y + 1) / 2) * size] });
		geo.dispose();
	}
	material.dispose();
	target.dispose();
	return out;
}
