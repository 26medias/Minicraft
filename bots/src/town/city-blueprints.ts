// Moved to build/library (build-bots T1); this shim goes in T3.
import { blueprintOf, LIBRARY } from '../build/library/registry.js';
import type { TownStyle } from '../build/library/styles.data.js';
export type CityKind = string;
export const CITY_KINDS: readonly string[] = LIBRARY.filter((d) => d.family === 'city').map((d) => d.kind);
export const isCityKind = (k: string): boolean => CITY_KINDS.includes(k);
export const anyBlueprint = (kind: string, s: TownStyle, seed: number) => blueprintOf(kind, s, seed);
export { apartment, mansion, office, park, skyscraper } from '../build/library/city.js';
