import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GRAPHICS_DEFAULTS, loadGraphicsSettings, saveGraphicsSettings } from './graphics-settings';

const store: Record<string, string> = {};
beforeEach(() => {
	for (const k of Object.keys(store)) delete store[k];
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => store[k] ?? null,
		setItem: (k: string, v: string) => {
			store[k] = v;
		},
	});
});
afterEach(() => vi.unstubAllGlobals());

describe('graphics settings', () => {
	it('defaults to everything on at full resolution', () => {
		expect(loadGraphicsSettings()).toEqual({ tufts: true, sway: true, liquidMotion: true, sparkle: true, embers: true, clouds: true, farLand: true, resolution: 'full' });
	});

	it('round-trips', () => {
		const s = { tufts: false, sway: true, liquidMotion: false, sparkle: false, embers: true, clouds: false, farLand: false, resolution: 'half' as const };
		saveGraphicsSettings(s);
		expect(loadGraphicsSettings()).toEqual(s);
	});

	it('replaces each bad value with its default, keeping the good ones', () => {
		store['minicraft:v1:graphics'] = JSON.stringify({ tufts: 'false', clouds: false, resolution: 'quarter', sway: 0 });
		expect(loadGraphicsSettings()).toEqual({ ...GRAPHICS_DEFAULTS, clouds: false });
	});

	it('survives broken JSON', () => {
		store['minicraft:v1:graphics'] = '{nope';
		expect(loadGraphicsSettings()).toEqual(GRAPHICS_DEFAULTS);
	});
});

it('far land is a switch, on by default, saved like the others', () => {
	expect(GRAPHICS_DEFAULTS.farLand).toBe(true);
	store['minicraft:v1:graphics'] = JSON.stringify({ farLand: false });
	expect(loadGraphicsSettings().farLand).toBe(false);
});
