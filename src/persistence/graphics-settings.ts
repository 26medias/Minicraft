/**
 * The Graphics screen's switches: the small effects (docs/lighting.md, "Small effects"), clouds, and
 * the render resolution. Per device, under their own key like the audio volumes (main.ts saves its
 * Options copy back at world start, which would put back old values).
 */
export type GraphicsSettings = {
	tufts: boolean;
	sway: boolean;
	liquidMotion: boolean;
	sparkle: boolean;
	embers: boolean;
	clouds: boolean;
	/** Planet worlds: far land, fog that opens up and the 600 ceiling when flying high. */
	farLand: boolean;
	resolution: 'full' | 'half';
};

const KEY = 'minicraft:v1:graphics';
export const GRAPHICS_DEFAULTS: GraphicsSettings = {
	tufts: true,
	sway: true,
	liquidMotion: true,
	sparkle: true,
	embers: true,
	clouds: true,
	farLand: true,
	resolution: 'full',
};

const SWITCHES = ['tufts', 'sway', 'liquidMotion', 'sparkle', 'embers', 'clouds', 'farLand'] as const;

export function loadGraphicsSettings(): GraphicsSettings {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return { ...GRAPHICS_DEFAULTS };
		const p = JSON.parse(raw) as Record<string, unknown>;
		const s = { ...GRAPHICS_DEFAULTS };
		for (const k of SWITCHES) if (typeof p[k] === 'boolean') s[k] = p[k];
		if (p.resolution === 'full' || p.resolution === 'half') s.resolution = p.resolution;
		return s;
	} catch {
		return { ...GRAPHICS_DEFAULTS };
	}
}

export function saveGraphicsSettings(s: GraphicsSettings): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(s));
	} catch {
		// storage full or blocked: the settings still apply for this session
	}
}

let current: GraphicsSettings | null = null;
const listeners: ((s: GraphicsSettings) => void)[] = [];

/** The live settings (loaded once). */
export function getGraphicsSettings(): GraphicsSettings {
	return { ...(current ??= loadGraphicsSettings()) };
}

/** From the Graphics screen: saved, then every listener applies it. */
export function setGraphicsSettings(next: GraphicsSettings): void {
	current = { ...next };
	saveGraphicsSettings(current);
	for (const fn of listeners) fn({ ...current });
}

/** Called on every change; the caller applies the current settings itself at start. */
export function onGraphicsSettings(fn: (s: GraphicsSettings) => void): void {
	listeners.push(fn);
}
