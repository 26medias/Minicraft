/**
 * The composer's one entry to the director and the mob AI (slice B4b A). The coordinator builds the shared parts once and hands them in:
 *
 *   const tuning = resolveTuning(api.storage.get('tuning'));
 *   const book = new MobBook(api);                         // the defences read it and call `book.hurt`
 *   const nav = new Navigator(api, { pool: tuning.nav.pool, cap: tuning.nav.cap });
 *   const siege = createSiege(api, tuning, book, nav);
 *   return {
 *     tick: () => { siege.tick(); },                       // BEFORE the defences' tick: the AI moves the mobs first
 *     onBlockEdit: (e) => siege.onBlockEdit(e),
 *     onCraft: (e) => siege.onCraft(e),
 *     onLeave: () => siege.onLeave(),                      // flush, then take the wave down; the host clears what is drawn after
 *     dispose: () => siege.dispose(),
 *   };
 *
 * It calls `nav.step(tuning.nav.pool)` itself (once a tick, in `warn` and `active`); the composer must not step the navigator.
 * It owns the storage key `director`, the HUD rows `wave` and `attack`, the map markers `treasure` and `gate0..2`, the crack group `treasure`
 * and the gate models. It never touches the `ammo` key, the defences or the drops.
 */
import type { BlockEdit, CraftKind, LeaveWhy, ModApi } from '../../../src/mods/types';
import type { Tuning } from '../tuning';
import { Cells } from './cells';
import { Director, type DirectorSnapshot } from './director';
import type { MobBook } from './mob-book';
import { MobAi } from './mobs-ai';
import type { Navigator } from './nav';

export type Siege = {
	/** One mod tick: the 1 Hz poll, the countdowns, the wave, the mobs, the search budget. Call it once per `ModInstance.tick`. */
	tick(): void;
	onBlockEdit(e: BlockEdit): void;
	/** A siege defence recipe crafted arms the siege (craft-before-place) and shows the first-defence toast once. */
	onCraft(e: { playerId: number; recipeId: string; kind: CraftKind }): void;
	/** Writes the director record again if the last write failed. */
	flush(): void;
	/** The player leaves or the pack goes off: flush, take the wave and its drawings down. Default `'off'` (= `dispose`): state -> off. `'exit'` (a world exit) keeps the saved state, so the next load runs the B6 reload rule. */
	onLeave(why?: LeaveWhy): void;
	dispose(): void;
	/** A copy of the director's state (see `DirectorSnapshot`). */
	state(): DirectorSnapshot;
	/** The seed of wave number `wave` in this session. */
	waveSeed(wave: number): number;
};

export function createSiege(api: ModApi, tuning: Tuning, book: MobBook, nav: Navigator): Siege {
	const cells = new Cells(api);
	const ai = new MobAi(api, tuning, book, nav, cells);
	const director = new Director(api, tuning, book, nav, ai, cells);
	return {
		tick: () => director.tick(),
		onBlockEdit: (e) => director.onBlockEdit(e),
		onCraft: (e) => director.onCraft(e),
		flush: () => director.flush(),
		onLeave: (why) => director.shutdown(why === 'exit'),
		dispose: () => director.shutdown(),
		state: () => director.snapshot(),
		waveSeed: (wave) => director.waveSeed(wave),
	};
}
