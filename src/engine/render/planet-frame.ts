import type * as THREE from 'three';
import { PLANET_UNIFORMS } from './planet-bend';
import { MESH_RADIUS } from '../world/radii';
import {
	FOG_GROUND, SEA_Y, curveFor, farPlaneFor, fogFor, limbAngle, nearPlaneFor, smoothHeight, spaceFor, squashFor,
} from '../world/planet-view';

/**
 * The planet, once per frame (spec §C2–C3): the bend's uniforms, the sky's fade to space, the fog and the camera's
 * planes, all from the camera's height. Inactive on non-wrap worlds: every uniform 0 and today's fog and planes.
 */
export class PlanetFrame {
	active = false;
	/** Graphics "See far away when flying high": off keeps the ground fog (and the 312 ceiling, set by main). */
	farLandOn = true;
	/** The fog the world should have when the camera is not submerged (setSubmerged restores this). */
	fog: { near: number; far: number } = { near: FOG_GROUND.near, far: FOG_GROUND.far };
	farLandVisible = false;
	/** DEV (planet-shots, spec §7 test 12c): bend nothing at any height, keeping fog and planes, for the "ground looks like today" diff. */
	forceFlat = false;
	private height = 256;
	private ySmooth = Number.NaN;

	setWorld(wraps: boolean, height: number): void {
		this.active = wraps;
		this.height = height;
		this.ySmooth = Number.NaN;
	}

	update(dt: number, camera: THREE.PerspectiveCamera, submerged: boolean, fog: THREE.Fog): void {
		const U = PLANET_UNIFORMS;
		const y = camera.position.y;
		let far = 500, near = 0.1;
		if (!this.active) {
			U.uCurve.value = 0; U.uSquash.value = 0; U.uSpace.value = 0; U.uLimb.value = Math.PI / 2;
			this.fog = { near: FOG_GROUND.near, far: FOG_GROUND.far };
			this.farLandVisible = false;
		} else {
			this.ySmooth = smoothHeight(this.ySmooth, y, dt);
			// The lower of the smoothed and the actual height: smoothing may calm the horizon, never bend more than the rule.
			const h = Math.min(this.ySmooth, y) - SEA_Y;
			U.uCurve.value = this.forceFlat ? 0 : curveFor(h);
			U.uSquash.value = this.forceFlat ? 0 : squashFor(y, this.height);
			U.uSpace.value = spaceFor(y);
			U.uLimb.value = limbAngle(h);
			this.fog = this.farLandOn ? fogFor(y - SEA_Y) : { near: FOG_GROUND.near, far: FOG_GROUND.far };
			this.farLandVisible = this.farLandOn && this.fog.far > MESH_RADIUS * 16;
			if (this.farLandOn) far = farPlaneFor(y - SEA_Y);
			near = nearPlaneFor(y, this.height);
		}
		if (!submerged) { fog.near = this.fog.near; fog.far = this.fog.far; }
		if (camera.far !== far || camera.near !== near) {
			camera.far = far;
			camera.near = near;
			camera.updateProjectionMatrix();
		}
	}
}
