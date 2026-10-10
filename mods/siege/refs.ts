/**
 * What the pack's rules data points at by name: the mob models, the projectile looks and the sounds. The pack check
 * (`checkPacks`, its `refs` argument) proves each one is a row of the pack and that every model is used by something.
 */
import { defenceDefs } from './defences';
import { GATE } from './models';
import { mobDefs } from './mobs';
import { SOUND } from './sounds';
import { DEFAULT_TUNING } from './tuning';

export function siegeRefs(): { models: string[]; looks: string[]; sounds: string[] } {
	const models = [...mobDefs(DEFAULT_TUNING).map((m) => m.model), GATE];
	const looks = defenceDefs(DEFAULT_TUNING).flatMap((d) => (d.payload.kind === 'projectile' ? [d.payload.look] : []));
	// `tnt` is the engine's blast sound, played with the treasure blast.
	return { models, looks: [...new Set(looks)], sounds: [...Object.values(SOUND), 'tnt'] };
}
