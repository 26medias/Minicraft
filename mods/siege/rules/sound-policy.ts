/**
 * Who hears a sound of the siege (spec C section 9 and C24). A friend sees the fight and helps, but only the owner gets the reward and the
 * big moments. Rules call these two functions instead of `sound.play`:
 *
 * - `playFight` (shot, hit, pop): once per roster player, gain 1 for the owner and 0.5 for each other player.
 * - `playOwnerOnly` (horn, fanfare, lost): the owner alone.
 *
 * When the roster holds only the owner (solo, or a world with one player online) both call `sound.play` exactly as spec B did, with no `to`,
 * so the solo sim keeps its meaning.
 *
 * Rules code: it reads the roster through `api.players()` and has no clock.
 */
import type { ModApi } from '../../../src/mods/types';

/** The gain of a fight sound for a player who is not its owner. */
export const FRIEND_GAIN = 0.5;

const aloneWith = (api: Pick<ModApi, 'players'>, ownerId: number): boolean => api.players().every((p) => p.id === ownerId);

export function playFight(api: Pick<ModApi, 'players' | 'sound'>, ownerId: number, name: string, x: number, y: number, z: number): void {
	const roster = api.players();
	if (roster.every((p) => p.id === ownerId)) {
		api.sound.play(name, x, y, z);
		return;
	}
	for (const p of roster) api.sound.play(name, x, y, z, { to: p.id, gain: p.id === ownerId ? 1 : FRIEND_GAIN });
}

export function playOwnerOnly(api: Pick<ModApi, 'players' | 'sound'>, ownerId: number, name: string): void {
	if (aloneWith(api, ownerId)) api.sound.play(name);
	else api.sound.play(name, undefined, undefined, undefined, { to: ownerId });
}
