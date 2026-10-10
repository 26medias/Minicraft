/**
 * The rules of the Treasure Siege. THIS IS A STUB (slice B3): the pack has its content but no behaviour yet. The director,
 * the mob AI and the defences arrive in slice B4b and replace `init`'s empty instance.
 */
import type { ModApi, ModInstance, ModRules } from '../../../src/mods/types';

export function siegeRules(): ModRules {
	return {
		init(_api: ModApi): ModInstance {
			return {};
		},
	};
}
