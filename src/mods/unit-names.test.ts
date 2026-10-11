/**
 * R6 (siege spec C, plan C5.1): the unit of the mod host is `mcmod-siege`. No new file may name a unit with the `minicraft-*` pattern (it also matches the live server
 * and its tunnel), and none may use `pkill` or `killall`. Only the rollout script names a live unit, and only by its exact name.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

/** Files the multiplayer siege added that exist on this branch. */
const NEW_FILES = ['server/systemd/mcmod-siege.service', 'server/scripts/compat-check.sh', 'scripts/modhost.ts', 'scripts/modhost-smoke.ts', 'scripts/lib/mp-harness.ts'];
/**
 * Files of slices that merge into `mobs` after this one was cut (the e2e of C4b) or that a later task of this slice adds. They are checked when they exist.
 * The final merge moves each one into NEW_FILES: `listed files exist` below then fails if a file in NEW_FILES is missing.
 */
const WHEN_PRESENT = ['server/scripts/siege-mp-rollout.sh', 'scripts/siege-mp-e2e.ts'];
const ROLLOUT = 'server/scripts/siege-mp-rollout.sh';

const present = (): string[] => [...NEW_FILES, ...WHEN_PRESENT.filter((f) => existsSync(f))];

describe('R6: unit names', () => {
	it('every file in NEW_FILES exists (a lint over a missing file would pass for nothing)', () => {
		for (const f of NEW_FILES) expect(existsSync(f), f).toBe(true);
	});
	// New files write "a live unit" in prose; they never write the pattern, not even in a comment.
	it('no new file uses a minicraft-* pattern, pkill or killall', () => {
		for (const f of present()) {
			const text = readFileSync(f, 'utf8');
			expect(text, f).not.toMatch(/minicraft-[*?[]/);
			expect(text, f).not.toMatch(/\b(pkill|killall)\b/);
		}
	});
	it('only the rollout script names a live unit', () => {
		// A unit-name pattern, not the URL text: a safety comment may say minicraft-server.leap-forward.ca (the live host name); it must not name the unit.
		for (const f of present().filter((x) => x !== ROLLOUT)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bminicraft-(server|tunnel)\b(?!\.leap-forward)/);
	});
	it('the rollout script names a live unit only by exact name', () => {
		if (!existsSync(ROLLOUT)) return;
		const text = readFileSync(ROLLOUT, 'utf8');
		for (const m of text.matchAll(/\bminicraft-([a-z]+(?:-[a-z]+)?)\b/g)) expect(['server', 'tunnel', 'mp', 'mp-backups'], m[0]).toContain(m[1]);
	});
	it('the new unit is named mcmod-siege and has no After= or Requires=', () => {
		expect(readdirSync('server/systemd')).toContain('mcmod-siege.service');
		expect(readFileSync('server/systemd/mcmod-siege.service', 'utf8')).not.toMatch(/^(After|Requires)=/m);
	});
	it('the unit uses %h and the @NODE@ placeholder, never a fixed home or node path', () => {
		const unit = readFileSync('server/systemd/mcmod-siege.service', 'utf8');
		expect(unit).toContain('@NODE@');
		expect(unit).toContain('%h/minicraft-mp/modhost.mjs');
		expect(unit).not.toMatch(/\/home\/|\/usr\/bin\/node/);
		expect(unit).toMatch(/^Restart=on-failure$/m);
		expect(unit).toMatch(/^RestartSec=5$/m);
		expect(unit).toMatch(/^TimeoutStopSec=10$/m);
	});
});
