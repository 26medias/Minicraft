/**
 * The rules of the Treasure Siege (spec B sections 6 to 8). This file only composes the parts; each one has its own file:
 * `siege.ts` (the director and the mob AI), `defence-ai.ts` (the defences), `nav.ts` (path search), `mob-book.ts` (the live mobs).
 *
 * Wiring, in the order of a tick:
 *  1. `siege.tick()`: the countdowns, the wave, the mobs move, and the one `nav.step` of the tick (the composer never steps the navigator).
 *  2. `defences.tick()`: unless the wave is HELD (the player is farther than the resume distance, `Siege.state().held`). A held wave is
 *     fully frozen: the mobs stand still, so the defences stand still too. A shot that was in the air lands when the wave resumes.
 *  3. The tick a wave is WON (`flags.won` went up) every defence is filled again (`defences.refill()`), no menu, no toast.
 *  4. When a wave ends (`warn` or `active` -> any other state: won, lost, treasure mined back, dropped) the ammo is flushed, after the
 *     defences' tick of that same tick, so the last shot of the wave is in the record. (Pack off: `onLeave` and `dispose` flush.)
 *
 * Hooks: `onBlockEdit` goes to both parts, `onCraft` to the siege (craft-before-place), `onLeave` and `dispose` to both (the host runs
 * them once, before it clears what is drawn). Storage keys: `director` (siege), `ammo` (defences), `tuning` (an override that is only read).
 *
 * No top-level calls: keep the module free of side effects, so the bundler can drop what is not used and so a pack that is not shipped stays out of a production build (`scripts/check-dist.ts`).
 */
import type { ModApi, ModInstance, ModRules } from '../../../src/mods/types';
import { resolveTuning } from '../tuning';
import { createDefences } from './defence-ai';
import { MobBook } from './mob-book';
import { Navigator } from './nav';
import { createSiege } from './siege';

export function siegeRules(): ModRules {
	return {
		init(api: ModApi): ModInstance {
			const tuning = resolveTuning(api.storage.get('tuning'));
			const book = new MobBook(api);
			const nav = new Navigator(api, { pool: tuning.nav.pool, cap: tuning.nav.cap });
			const siege = createSiege(api, tuning, book, nav);
			const defences = createDefences(api, tuning, book);
			let inWave = false;
			let wonSeen = siege.state().flags.won;
			return {
				tick() {
					siege.tick();
					const s = siege.state();
					if (!s.held) defences.tick();
					// A won wave fills every defence again, with no menu (the playtest ran dry by wave 6). A lost one does not.
					if (s.flags.won > wonSeen) defences.refill();
					wonSeen = s.flags.won;
					const waveOn = s.state === 'warn' || s.state === 'active';
					if (inWave && !waveOn) defences.flush();
					inWave = waveOn;
				},
				onBlockEdit(e) {
					siege.onBlockEdit(e);
					defences.onBlockEdit(e);
				},
				onCraft(e) {
					siege.onCraft(e);
				},
				onLeave(_p, why) {
					siege.onLeave(why);
					defences.onLeave();
				},
				dispose() {
					siege.dispose();
					defences.dispose();
				},
			};
		},
	};
}
