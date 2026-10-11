// Structure guard for the geotag wiring in src/main.ts (docs/geotags.md): multiplayer only, behind one condition.
// main.ts cannot be imported in a test (it boots the game), so this reads the source and pins the shape.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = readFileSync(fileURLToPath(new URL('../main.ts', import.meta.url)), 'utf8');

/** The text of `function wireMultiplayer(...) { ... }`: from its signature to the pause-menu comment that follows it. */
function wireMultiplayerBody(): string {
	const start = src.indexOf('function wireMultiplayer(');
	const end = src.indexOf('// Pause menu (spec §3).', start);
	expect(start, 'function wireMultiplayer( not found: update this guard with the refactor').toBeGreaterThan(-1);
	expect(end, 'the "// Pause menu (spec §3)." marker after wireMultiplayer not found: update this guard').toBeGreaterThan(start);
	return src.slice(start, end);
}

const count = (text: string, needle: string) => text.split(needle).length - 1;

describe('geotag wiring in main.ts', () => {
	// Red on: constructing the store at startGame level or anywhere solo runs (the single-player store the spec forbids).
	it('constructs the store exactly once, inside wireMultiplayer (multiplayer only)', () => {
		expect(count(src, 'new GeotagStore(')).toBe(1);
		expect(count(wireMultiplayerBody(), 'new GeotagStore(')).toBe(1);
	});

	// Red on: constructing the store without the kill switch / welcome.tags condition, or reading the switch from any
	// storage but localStorage (`sessionStorage.getItem`, another key, a literal, no read at all). The pin is an exact
	// regex on purpose, so it is also red on a harmless respelling of that line (`window.localStorage.getItem(k)`):
	// whoever refactors the line updates this guard with it. What the callback does with each storage is
	// `geotagsEnabled`'s own test in `geotag-switch.test.ts`; nothing here could run the closure anyway.
	it('builds it only behind geotagsEnabled(client.tagLimits, <localStorage read>)', () => {
		expect(wireMultiplayerBody()).toMatch(/geotagsEnabled\(client\.tagLimits, \(k\) => localStorage\.getItem\(k\)\) \? new GeotagStore\(\) : null/);
	});

	// Red on: giving the world map a tag source in solo (mpTags assigned outside wireMultiplayer).
	it('assigns the map tag source only inside wireMultiplayer, and the map draw reads it', () => {
		expect(count(src, 'mpTags = ')).toBe(1);
		expect(count(wireMultiplayerBody(), 'mpTags = ')).toBe(1);
		expect(src).toContain('worldMap.draw({ x: player.position[0], z: player.position[2], yaw: cam.yaw }, mpMarkers?.() ?? [], mpTags?.() ?? [], mpKingdoms?.() ?? [], mpModLink?.markers() ?? modHost?.markers() ?? [])'); // the fifth argument is the siege's map markers: the multiplayer link's (spec C section 8), else the solo host's (Mod API v2); modHost is null in multiplayer
	});

	// Red on: forgetting to feed the minimap, or to clear on a lost connection.
	it('feeds the minimap and clears on freeze', () => {
		const body = wireMultiplayerBody();
		expect(body).toContain('minimap.update(now, world, player, cam.yaw, remote.positions(), tagStore ? tagStore.all() : [], kingdoms.all())');
		expect(body).toMatch(/loop\.mpDisconnected = true;\s*mpStopVoice\?\.\(\);\s*tagStore\?\.clear\(\);/);
	});

	// Red on: a route that forgets one of the three message types.
	it('routes tags, tag and tag-gone into the store', () => {
		expect(wireMultiplayerBody()).toMatch(/case 'tags':\s*case 'tag':\s*case 'tag-gone':\s*tagStore\?\.apply\(m\);\s*break;/);
	});
});
