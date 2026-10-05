// Moved to build/library (build-bots T1); this shim goes in T3.
import { blueprintOf, def, LIBRARY } from '../build/library/registry.js';
import type { TownStyle } from '../build/library/styles.data.js';
export type { Blueprint } from '../build/library/draft.js';
export { chimney, door, Draft, flatRoof, gableX, pick, roofTop, seeded, shell, windowAt } from '../build/library/draft.js';
export type BuildingKind = string;
export const BUILDING_NAMES: Readonly<Record<string, string>> = Object.fromEntries(LIBRARY.map((d) => [d.kind, d.name]));
export function blueprint(kind: BuildingKind, s: TownStyle, seed: number) {
	if (def(kind).family !== 'village') throw new Error(`${kind} is a city building: use cityBlueprint`);
	return blueprintOf(kind, s, seed);
}
