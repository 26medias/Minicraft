import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { buildScene, buildIdleScene } from '../../scripts/gen-mod-bandwidth';
import { encodeFrames } from './mod-wire';

const FILE = 'src/net/testdata/mod-bandwidth.ndjson';
const CLIENT = 2; // one human; the scene sends other rows to player 3, which this client does not receive
/** Bytes per second that ONE client receives: the broadcast frames plus its own per-player frames (`hl` is per-player). */
const bytesPerSecond = (scene: ReturnType<typeof buildScene>) =>
	scene.ticks
		.flatMap((t) => [...encodeFrames('siege', t.n, t.broadcast), ...encodeFrames('siege', t.n, t.perPlayer.get(CLIENT) ?? [], CLIENT)])
		.reduce((s, f) => s + f.length, 0) / (scene.ticks.length / 10);
/** Ticks in which this client gets any frame. */
const busyTicks = (scene: ReturnType<typeof buildScene>) => scene.ticks.filter((t) => t.broadcast.length > 0 || (t.perPlayer.get(CLIENT) ?? []).length > 0).length;

describe('mod bandwidth (spec §12)', () => {
	it('importing the generator writes nothing (the fixture keeps its mtime)', () => {
		const before = statSync(FILE).mtimeMs;
		// A second evaluation of the module (the `?again` query makes a new module id): a missing main guard writes the file now.
		const again = '../../scripts/gen-mod-bandwidth?again';
		return import(/* @vite-ignore */ again).then(() => expect(statSync(FILE).mtimeMs).toBe(before));
	});
	it('the committed fixture equals the recomputed one, byte for byte', () => {
		expect(readFileSync(FILE, 'utf8')).toBe(buildScene().ndjson());
	});
	it('20 mobs with 6 frozen and 10 shots a second stay at 10 KB/s or less per client', () => {
		expect(bytesPerSecond(buildScene())).toBeLessThanOrEqual(10_000);
	});
	it('an idle siege (a countdown line once a second, static markers) sends at most one busy tick per 10 ticks plus the start, and stays at 1 KB/s or less', () => {
		const idle = buildIdleScene();
		expect(busyTicks(idle)).toBeGreaterThan(0); // the scene is not empty
		expect(busyTicks(idle)).toBeLessThanOrEqual(Math.ceil(idle.ticks.length / 10) + 1); // 11 for 100 ticks; a line every tick makes 100
		expect(bytesPerSecond(idle)).toBeLessThanOrEqual(1_000); // about 110 B/s here. A line every tick is about 928 B/s: under the bound, so the tick count above is the check that catches it.
	});
});
