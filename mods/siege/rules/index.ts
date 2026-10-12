/**
 * The rules of the Treasure Siege (spec B sections 6 to 8, spec C section 9). This file only composes the parts; each one has its own file:
 * `siege.ts` (the director and the mob AI), `defence-ai.ts` (the defences), `nav.ts` (path search), `mob-book.ts` (the live mobs),
 * `owner.ts` (keys and kingdom boxes), `caps.ts` (the world caps), `sound-policy.ts` (who hears what).
 *
 * One WORLD has one `MobBook`, one `Navigator` and one `Defences`. One PLAYER has one `Siege` (a director and a mob AI), made in `onJoin` and
 * ended in `onLeave`: solo is a roster of one (the player, id 0), a multiplayer world has one per player whose switch is on. A siege sees only
 * its own mobs (`book.view(owner)`); the defences see them all (a friend's defences shoot at every mob).
 *
 * Wiring, in the order of a tick:
 *  1. `siege.tick()` of every player, in join order: the countdowns, the wave, the mobs move.
 *  2. `nav.step(pool)`, ONCE: the 800 expansions of a tick are shared by all sieges, so no siege steps the navigator.
 *  3. `defences.tick()`: unless EVERY wave is HELD (its player is away, or farther than the resume distance, `Siege.state().held`). A held wave
 *     is fully frozen: the mobs stand still, so the defences stand still too. A shot that was in the air lands when the wave resumes. When
 *     some waves run and others are held, the defences tick and skip the mobs of the held waves.
 *  4. The tick a wave is WON (`flags.won` went up) the defences are filled again (`defences.refill()`; in multiplayer only those near the
 *     winner's treasure), no menu, no toast.
 *  5. When a wave ends (`warn` or `active` -> any other state: won, lost, treasure mined back, dropped) the ammo is flushed, after the
 *     defences' tick of that same tick, so the last shot of the wave is in the record. (Pack off: `onLeave` and `dispose` flush.)
 *
 * Hooks: `onJoin` makes the siege of a player, `onBlockEdit` goes to every siege and to the defences, `onCraft` to the siege of the player who
 * crafted (craft-before-place), `onCode` (a test code typed in the I screen) to the siege of the player who typed it, `onLeave` flushes the director, ends that player's siege and flushes the ammo, `dispose` ends what is left.
 * Storage keys: `director` (siege; in the player's own scope), `ammo` (defences; world scope), `tuning` (an override that is only read).
 *
 * No top-level calls: keep the module free of side effects, so the bundler can drop what is not used and so a pack that is not shipped stays out of a production build (`scripts/check-dist.ts`).
 */
import type { ModApi, ModInstance, ModRules } from '../../../src/mods/types';
import { resolveTuning } from '../tuning';
import { Caps } from './caps';
import { createDefences, type RefillNear } from './defence-ai';
import { MobBook } from './mob-book';
import { Navigator } from './nav';
import { inBox, makeOwner, seedFor } from './owner';
import { createSiege, type SiegeEntry } from './siege';

export function siegeRules(): ModRules {
	return {
		init(api: ModApi): ModInstance {
			const tuning = resolveTuning(api.storage.get('tuning'));
			const book = new MobBook(api);
			const nav = new Navigator(api, { pool: tuning.nav.pool, cap: tuning.nav.cap });
			const caps = new Caps({ wavesMax: tuning.director.wavesMax, gateMax: tuning.director.gateMax });
			const sieges = new Map<number, SiegeEntry>();
			/** The owners whose wave is frozen this tick (held or away). */
			const frozen = new Set<number>();
			/** The base of the wave seeds of a multiplayer world: ONE draw of `api.random()`, taken at the first join (solo draws in its director, as before). */
			let seedBase: number | null = null;
			/** Solo: the one siege is the player 0. Multiplayer roster ids start at 1, so id 0 present means solo. */
			const solo = (): boolean => sieges.has(0);
			const defences = createDefences(api, tuning, book, undefined, {
				ownerAt(x, y, z) {
					if (solo()) return 0;
					for (const zone of api.zones()) if (inBox(zone.box, x, y, z)) return zone.ownerId;
					return null;
				},
				frozen: (m) => frozen.has(m.owner),
			});
			/** Where the winner's wave refills the defences (multiplayer: near his treasure). Solo refills every defence, as in spec B. */
			const refillAt = (id: number): RefillNear | null | undefined => {
				if (id === 0) return undefined;
				const t = api.treasure(id);
				return t === null ? null : { x: t.x, z: t.z, distance: tuning.director.nearDistance };
			};
			return {
				onJoin(p) {
					if (sieges.has(p.id)) return;
					const owner = makeOwner(p);
					let seed: number | undefined;
					if (p.id !== 0) {
						seedBase ??= Math.floor(api.random() * 4294967296) >>> 0;
						seed = seedFor(seedBase, p.key);
					}
					const colorOf = (): string | undefined => api.players().find((q) => q.id === p.id)?.color;
					const siege = createSiege(api, tuning, book.view(p.id, colorOf), nav, {
						owner, storage: api.playerStorage(p.id), caps, ...(seed === undefined ? {} : { seed }),
					});
					const snap = siege.state();
					sieges.set(p.id, { siege, inWave: false, wonSeen: snap.flags.won, snap });
				},
				tick() {
					for (const e of sieges.values()) e.siege.tick();
					nav.step(tuning.nav.pool);
					frozen.clear();
					let someRun = sieges.size === 0;
					for (const [id, e] of sieges) {
						e.snap = e.siege.state();
						if (e.snap.held) frozen.add(id);
						else someRun = true;
					}
					if (someRun) defences.tick();
					for (const [id, e] of sieges) {
						const s = e.snap;
						// A won wave fills the defences again, with no menu (the playtest ran dry by wave 6). A lost one does not.
						if (s.flags.won > e.wonSeen) {
							const near = refillAt(id);
							if (near === undefined) defences.refill();
							else if (near !== null) defences.refill(near);
						}
						e.wonSeen = s.flags.won;
						const waveOn = s.state === 'warn' || s.state === 'active';
						if (e.inWave && !waveOn) defences.flush();
						e.inWave = waveOn;
					}
				},
				onBlockEdit(e) {
					for (const x of sieges.values()) x.siege.onBlockEdit(e);
					defences.onBlockEdit(e);
				},
				onCraft(e) {
					sieges.get(e.playerId)?.siege.onCraft(e);
				},
				// The test codes for parents ("Small wave", "Medium wave", "Big wave", "Wave now"). Solo: the browser host calls it. Multiplayer: the host runner calls it for the roster player who typed the code (mod-up kind code).
				onCode(e) {
					return sieges.get(e.playerId)?.siege.code(e.key);
				},
				onLeave(p, why) {
					const e = sieges.get(p.id);
					if (e !== undefined) {
						e.siege.flush(); // the record is written before the wave is taken down (and before his storage scope closes)
						e.siege.onLeave(why);
						sieges.delete(p.id);
						frozen.delete(p.id);
					}
					defences.onLeave();
				},
				dispose() {
					for (const e of sieges.values()) e.siege.dispose();
					defences.dispose();
				},
			};
		},
	};
}
